import { describe, test, expect, beforeAll, afterEach, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';
import { openViewMenu } from './viewMenuHelpers.js';

// See docs/decisions/ADR-024-sub-models.md. Render-level smoke tests
// complementing the pure-function coverage in VisualDesigner.test.js
// (buildGraphFromModel) and ghosts.test.js (collapse-aware instance
// resolution) — this file exercises the actual SubModelNode component and
// the collapse toggle's readOnly-exception behavior.
afterEach(cleanup);

function setMobile(isMobile) {
  window.matchMedia = query => ({
    matches: query.includes('max-width') ? isMobile : false,
    media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  });
}

// The sub-model show/hide checkboxes and Flatten live in the canvas View
// menu's Sub-models section (ViewMenu.jsx) — closed by default, so every
// test that interacts with them opens the menu first.
function openSubModelsDropdown() {
  openViewMenu();
}

function modelWithSubModel(overrides = {}) {
  return {
    stocks: [{ id: 's1', name: 'reservoir', units: '', initialEquation: '100', subModelId: 'sm1' }],
    flows: [], auxiliaries: [{ id: 'a1', name: 'rate', units: '', equation: '0.1', subModelId: 'sm1' }], constants: [],
    tableFunctions: [], causalLinks: [],
    subModels: [{ id: 'sm1', name: 'Production', color: '#3498DB', headlineVariableId: 's1' }],
    graph: { nodes: { s1: { x: 0, y: 0 }, a1: { x: 200, y: 0 } }, subModelLayout: { sm1: { collapsed: false } } },
    experimentDefaults: {},
    ...overrides,
  };
}

describe('SubModelNode — Design view', () => {
  test('an expanded sub-model renders its name and member count', () => {
    setMobile(false);
    const { container } = render(<VisualDesigner model={modelWithSubModel()} onChange={() => {}} />);
    // getAllByText, not getByText — "Production" also appears as a row
    // label inside the Sub-models dropdown once it's opened (closed by
    // default, so usually just the one canvas-container match here — see
    // ADR-024's "upgrade sectors" migration for why a sub-model doubles as
    // a filter-list entry too), so this tolerates either count.
    expect(screen.getAllByText('Production').length).toBeGreaterThan(0);
    // Scoped to the canvas itself (@xyflow/react's own `.react-flow` root)
    // — the unified right panel's Model tab can independently show a bare
    // "2" too (e.g. a warning-count badge), which sits outside the canvas.
    expect(within(container.querySelector('.react-flow')).getByText('2')).toBeTruthy(); // member count badge
  });

  test('clicking the fold toggle persists collapsed:true via onChange, not local-only state', () => {
    setMobile(false);
    const onChange = vi.fn();
    render(<VisualDesigner model={modelWithSubModel()} onChange={onChange} />);
    fireEvent.click(screen.getByTitle('Collapse sub-model'));
    expect(onChange).toHaveBeenCalledTimes(1);
    const patch = onChange.mock.calls[0][0];
    expect(patch.graph.subModelLayout.sm1.collapsed).toBe(true);
  });

  test('a collapsed sub-model shows the small labeled box instead of its members', () => {
    setMobile(false);
    const collapsedModel = modelWithSubModel({ graph: { nodes: { s1: { x: 0, y: 0 }, a1: { x: 200, y: 0 } }, subModelLayout: { sm1: { collapsed: true } } } });
    const { container } = render(<VisualDesigner model={collapsedModel} onChange={() => {}} />);
    expect(screen.getByTitle('Expand sub-model')).toBeTruthy();
    expect(screen.getByText(/2 variables/)).toBeTruthy();
    // Members are hidden — React Flow doesn't render a DOM node for a
    // hidden node at all, so their STOCK/AUX badges shouldn't appear.
    expect(container.textContent).not.toMatch(/STOCK/);
  });
});

describe('SubModelNode — Run view headline sparkline (ADR-024 §5)', () => {
  test('a collapsed sub-model in readOnly mode with simulationResult shows its headline value', () => {
    setMobile(false);
    const collapsedModel = modelWithSubModel({ graph: { nodes: { s1: { x: 0, y: 0 }, a1: { x: 200, y: 0 } }, subModelLayout: { sm1: { collapsed: true } } } });
    const simulationResult = { timeAxis: [0, 1, 2], timeSeries: { s1: [100, 150, 200] } };
    render(
      <VisualDesigner
        model={collapsedModel} onChange={() => {}} readOnly
        simulationResult={simulationResult} scrubIndex={2} showSparklines
      />,
    );
    // headlineVariableId is 's1', whose value at scrubIndex 2 is 200 —
    // reuses computeScrubValues, the exact mechanism StockNode's own value
    // badge already reads. getAllByText, not getByText -- the readOnly
    // Variable Explorer now also lists "reservoir" (stocks are shown
    // there too) with that same live value in its own column, so the
    // sub-model's headline badge is one of (at least) two matches.
    expect(screen.getAllByText('200').length).toBeGreaterThan(0);
  });

  test('a collapsed sub-model with no headlineVariableId falls back to name + count, no crash', () => {
    setMobile(false);
    const noHeadline = modelWithSubModel({
      subModels: [{ id: 'sm1', name: 'Production', color: '#3498DB', headlineVariableId: null }],
      graph: { nodes: { s1: { x: 0, y: 0 }, a1: { x: 200, y: 0 } }, subModelLayout: { sm1: { collapsed: true } } },
    });
    const simulationResult = { timeAxis: [0, 1], timeSeries: { s1: [100, 150] } };
    expect(() => render(
      <VisualDesigner model={noHeadline} onChange={() => {}} readOnly simulationResult={simulationResult} scrubIndex={1} showSparklines />,
    )).not.toThrow();
    expect(screen.getByText(/2 variables/)).toBeTruthy();
  });
});

describe('SubModelNode — readOnly (Run/Flow-replay) collapse exception', () => {
  // ADR-024 (December 2026 amendment): opening/closing a box is a view
  // action, so it stays live in readOnly mode — but it is the SURFACE's
  // override, never a model edit. Every other node affordance (rename, drag,
  // delete, connect) is disabled there.
  test('the fold toggle stays live in readOnly mode without editing the model', () => {
    setMobile(false);
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={modelWithSubModel()} onChange={onChange} readOnly />);
    expect(container.querySelectorAll('[title="Collapse sub-model"]').length).toBe(1);
    fireEvent.click(screen.getByTitle('Collapse sub-model'));
    expect(onChange).not.toHaveBeenCalled();
    // Folded on this canvas: the box now offers Expand and its members are gone.
    expect(container.querySelectorAll('[title="Expand sub-model"]').length).toBe(1);
    expect(within(container.querySelector('.react-flow')).getByTitle('Production — 2 variables, collapsed')).toBeTruthy();
    expect(container.querySelector('.react-flow__node[data-id="s1"]')).toBeNull();
  });

  test('rename is disabled in readOnly mode (onRename is null)', () => {
    setMobile(false);
    const onChange = vi.fn();
    render(<VisualDesigner model={modelWithSubModel()} onChange={onChange} readOnly />);
    const [label] = screen.getAllByText('Production'); // see the getAllByText note above
    fireEvent.doubleClick(label);
    // No editable <input> should appear — EditableLabel only enters edit
    // mode when it has something to commit to; with onRename null here it
    // still flips local `editing` state, but the commit is a safe no-op.
    // The behavior under test is that no exception is thrown and onChange
    // is never called as a result of the double-click alone.
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('Flatten sub-models toggle (SubModelsDropdown)', () => {
  test('checking Flatten sub-models expands a collapsed sub-model and removes the colored container', () => {
    setMobile(false);
    const collapsedModel = modelWithSubModel({ graph: { nodes: { s1: { x: 0, y: 0 }, a1: { x: 200, y: 0 } }, subModelLayout: { sm1: { collapsed: true } } } });
    const { container } = render(<VisualDesigner model={collapsedModel} onChange={() => {}} />);
    expect(screen.getByText(/2 variables/)).toBeTruthy(); // collapsed box is showing
    expect(container.textContent).not.toMatch(/STOCK/);   // members hidden
    openSubModelsDropdown();
    fireEvent.click(screen.getByLabelText('Flatten sub-models'));
    expect(screen.queryByText(/2 variables/)).toBeNull();  // container gone — members flat
    expect(container.textContent).toMatch(/STOCK/);       // members now visible
  });

  test('unchecking Flatten sub-models restores the colored container and its fold state', () => {
    setMobile(false);
    const collapsedModel = modelWithSubModel({ graph: { nodes: { s1: { x: 0, y: 0 }, a1: { x: 200, y: 0 } }, subModelLayout: { sm1: { collapsed: true } } } });
    const { container } = render(<VisualDesigner model={collapsedModel} onChange={() => {}} />);
    openSubModelsDropdown();
    fireEvent.click(screen.getByLabelText('Flatten sub-models'));
    expect(screen.queryByText(/2 variables/)).toBeNull();
    fireEvent.click(screen.getByLabelText('Flatten sub-models'));
    expect(screen.getByText(/2 variables/)).toBeTruthy(); // still collapsed:true — the model was never touched
    expect(container.textContent).not.toMatch(/STOCK/);
  });

  // Run has the same View menu (with its own remembered settings), so the
  // sub-model show/hide + Flatten options are available there too — only
  // "Manage sub-models…" (an authoring jump) is Design-only.
  test('the Sub-models section is available in readOnly too, without Manage sub-models', () => {
    setMobile(false);
    render(<VisualDesigner model={modelWithSubModel()} onChange={() => {}} readOnly onNavigateToTab={vi.fn()} />);
    openSubModelsDropdown();
    expect(screen.getByLabelText('Flatten sub-models')).toBeTruthy();
    expect(screen.queryByText('Manage sub-models…')).toBeNull();
  });
});

describe('Sub-models show/hide checkboxes (View menu) — independent per sub-model', () => {
  function modelWithTwoSubModels() {
    return {
      stocks: [
        { id: 's1', name: 'reservoir', units: '', initialEquation: '100', subModelId: 'sm1' },
        { id: 's2', name: 'headcount', units: '', initialEquation: '10', subModelId: 'sm2' },
      ],
      flows: [], auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [],
      subModels: [
        { id: 'sm1', name: 'Production', color: '#3498DB' },
        { id: 'sm2', name: 'HR', color: '#E74C3C' },
      ],
      graph: { nodes: { s1: { x: 0, y: 0 }, s2: { x: 400, y: 0 } }, subModelLayout: {} },
      experimentDefaults: {},
    };
  }

  test('unchecking one sub-model hides its container and members, leaving the other sub-model untouched', () => {
    setMobile(false);
    const { container } = render(<VisualDesigner model={modelWithTwoSubModels()} onChange={() => {}} />);
    expect(container.querySelector('.react-flow__node[data-id="subModel:sm1"]')).toBeTruthy();
    expect(container.querySelector('.react-flow__node[data-id="subModel:sm2"]')).toBeTruthy();

    openSubModelsDropdown();
    fireEvent.click(screen.getByLabelText('Production')); // sm1

    expect(container.querySelector('.react-flow__node[data-id="subModel:sm1"]')).toBeNull();
    expect(container.querySelector('.react-flow__node[data-id="s1"]')).toBeNull();
    // sm2 (HR) is completely unaffected — independent, not one-at-a-time.
    expect(container.querySelector('.react-flow__node[data-id="subModel:sm2"]')).toBeTruthy();
    expect(container.querySelector('.react-flow__node[data-id="s2"]')).toBeTruthy();
  });

  test('re-checking a hidden sub-model brings its container and members back', () => {
    setMobile(false);
    const { container } = render(<VisualDesigner model={modelWithTwoSubModels()} onChange={() => {}} />);
    openSubModelsDropdown();
    const checkbox = screen.getByLabelText('Production');
    fireEvent.click(checkbox); // hide
    expect(container.querySelector('.react-flow__node[data-id="s1"]')).toBeNull();
    fireEvent.click(checkbox); // show again
    expect(container.querySelector('.react-flow__node[data-id="subModel:sm1"]')).toBeTruthy();
    expect(container.querySelector('.react-flow__node[data-id="s1"]')).toBeTruthy();
  });

  test('hiding a sub-model never touches the model — onChange is not called', () => {
    setMobile(false);
    const onChange = vi.fn();
    render(<VisualDesigner model={modelWithTwoSubModels()} onChange={onChange} />);
    openSubModelsDropdown();
    fireEvent.click(screen.getByLabelText('Production'));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('Fold from the View menu — same collapsed:true state as the canvas fold toggle', () => {
  function modelWithTwoSubModels() {
    return {
      stocks: [
        { id: 's1', name: 'reservoir', units: '', initialEquation: '100', subModelId: 'sm1' },
        { id: 's2', name: 'headcount', units: '', initialEquation: '10', subModelId: 'sm2' },
      ],
      flows: [], auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [],
      subModels: [
        { id: 'sm1', name: 'Production', color: '#3498DB' },
        { id: 'sm2', name: 'HR', color: '#E74C3C' },
      ],
      graph: { nodes: { s1: { x: 0, y: 0 }, s2: { x: 400, y: 0 } }, subModelLayout: {} },
      experimentDefaults: {},
    };
  }

  test('the row\'s fold button writes graph.subModelLayout collapsed:true via onChange', () => {
    setMobile(false);
    const onChange = vi.fn();
    render(<VisualDesigner model={modelWithTwoSubModels()} onChange={onChange} />);
    openSubModelsDropdown();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Production' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const patch = onChange.mock.calls[0][0];
    expect(patch.graph.subModelLayout.sm1.collapsed).toBe(true);
    // sm2 was left alone — per-sub-model, not all-or-nothing.
    expect(patch.graph.subModelLayout.sm2?.collapsed ?? false).toBe(false);
  });

  test('Collapse all folds every sub-model in one change; Expand all opens them again', () => {
    setMobile(false);
    const onChange = vi.fn();
    // Stateful harness: the canvas only reflects collapsed state through the
    // model prop, so feed each patch back in the way ModelDetail does.
    function Harness() {
      const [m, setM] = useState(modelWithTwoSubModels());
      return (
        <VisualDesigner
          model={m}
          onChange={p => { onChange(p); setM(prev => ({ ...prev, ...p, graph: { ...prev.graph, ...(p.graph || {}) } })); }}
        />
      );
    }
    const { container } = render(<Harness />);
    openSubModelsDropdown();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const patch = onChange.mock.calls[0][0];
    expect(patch.graph.subModelLayout.sm1.collapsed).toBe(true);
    expect(patch.graph.subModelLayout.sm2.collapsed).toBe(true);
    // Folded into their boxes: both containers now offer Expand, not Collapse.
    expect(container.querySelectorAll('[title="Expand sub-model"]').length).toBe(2);
    expect(container.querySelectorAll('[title="Collapse sub-model"]').length).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    expect(container.querySelectorAll('[title="Collapse sub-model"]').length).toBe(2);
    expect(container.querySelectorAll('[title="Expand sub-model"]').length).toBe(0);
  });

  test('folding from the View menu works in readOnly as a surface override', () => {
    setMobile(false);
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={modelWithTwoSubModels()} onChange={onChange} readOnly />);
    openSubModelsDropdown();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Production' }));
    expect(onChange).not.toHaveBeenCalled();
    // The canvas reflects it even though the model prop was not rewritten.
    expect(container.querySelectorAll('[title="Expand sub-model"]').length).toBe(1);
    expect(container.querySelector('.react-flow__node[data-id="s1"]')).toBeNull();
    expect(container.querySelector('.react-flow__node[data-id="s2"]')).not.toBeNull();
  });
});

describe('"Manage sub-models…" (View menu)', () => {
  test('calls onNavigateToTab(\'model\', \'forms\', \'sectors\') and closes the menu', () => {
    setMobile(false);
    const onNavigateToTab = vi.fn();
    render(<VisualDesigner model={modelWithSubModel()} onChange={() => {}} onNavigateToTab={onNavigateToTab} />);
    openSubModelsDropdown();
    fireEvent.click(screen.getByText('Manage sub-models…'));
    expect(onNavigateToTab).toHaveBeenCalledWith('model', 'forms', 'sectors');
    expect(screen.queryByText('Manage sub-models…')).toBeNull();
  });

  test('is absent when onNavigateToTab is not provided', () => {
    setMobile(false);
    render(<VisualDesigner model={modelWithSubModel()} onChange={() => {}} />);
    openSubModelsDropdown();
    expect(screen.queryByText('Manage sub-models…')).toBeNull();
  });
});

describe('Table functions as sub-model members', () => {
  // Auxiliary/table-function nodes are filtered out unless the model's
  // view prefs list them in visibleTypes (the default is stock+flow only),
  // so these tests seed a per-model pref making every kind visible.
  function seedAllKindsVisible() {
    localStorage.setItem('sd.viewPrefs.smTfTest', JSON.stringify({ visibleTypes: ['stock', 'flow', 'auxiliary', 'constant', 'tableFunction'] }));
  }
  afterEach(() => localStorage.removeItem('sd.viewPrefs.smTfTest'));

  function modelWithTableFunctionMember(collapsed) {
    return modelWithSubModel({
      id: 'smTfTest',
      tableFunctions: [{ id: 'tf1', name: 'lookup', xyData: [{ x: 0, y: 0 }, { x: 1, y: 1 }], subModelId: 'sm1' }],
      graph: { nodes: { s1: { x: 0, y: 0 }, a1: { x: 200, y: 0 }, tf1: { x: 400, y: 0 } }, subModelLayout: { sm1: { collapsed } } },
    });
  }

  test('an expanded sub-model counts a table-function member and shows its LOOKUP badge', () => {
    setMobile(false);
    seedAllKindsVisible();
    const { container } = render(<VisualDesigner model={modelWithTableFunctionMember(false)} onChange={() => {}} />);
    // The member count sits in the sub-model's own header; the Health badge may also read 3.
    expect(within(container.querySelector('.submodel-drag-handle')).getByText('3')).toBeTruthy(); // member count now includes the lookup curve
    expect((container.textContent.match(/TABLE/g) || []).length).toBe(1);
  });

  test('collapsing a sub-model hides its table-function member with the rest', () => {
    setMobile(false);
    seedAllKindsVisible();
    const { container } = render(<VisualDesigner model={modelWithTableFunctionMember(true)} onChange={() => {}} />);
    expect(screen.getByText(/3 variables/)).toBeTruthy();
    expect(container.textContent).not.toMatch(/TABLE/);
  });

  test('flattening a collapsed sub-model brings its table-function member back', () => {
    setMobile(false);
    seedAllKindsVisible();
    const { container } = render(<VisualDesigner model={modelWithTableFunctionMember(true)} onChange={() => {}} />);
    expect(container.textContent).not.toMatch(/TABLE/);
    openSubModelsDropdown();
    fireEvent.click(screen.getByLabelText('Flatten sub-models'));
    expect(container.textContent).toMatch(/TABLE/);
  });
});

describe('Ghosts of collapsed sub-model members', () => {
  // A ghost of a member is the same variable, so it must be hidden the
  // moment its sub-model collapses — otherwise a floating orphan ghost is
  // left on the bare canvas while its edges re-route into the container box.
  function seedAllKindsVisible() {
    localStorage.setItem('sd.viewPrefs.smGhostTest', JSON.stringify({ visibleTypes: ['stock', 'flow', 'auxiliary', 'constant', 'tableFunction'] }));
  }
  afterEach(() => localStorage.removeItem('sd.viewPrefs.smGhostTest'));

  function modelWithGhostedMember(collapsed) {
    return modelWithSubModel({
      id: 'smGhostTest',
      graph: {
        nodes: { s1: { x: 0, y: 0 }, a1: { x: 200, y: 0 } },
        ghosts: [{ id: 'g1', variableId: 'a1', x: 500, y: 400 }], // ghost of the auxiliary 'a1'
        subModelLayout: { sm1: { collapsed } },
      },
    });
  }

  function countBadges(container, badge) {
    return (container.textContent.match(new RegExp(badge, 'g')) || []).length;
  }

  test('expanded: the primary AND its ghost both render (two CALC badges)', () => {
    setMobile(false);
    seedAllKindsVisible();
    const { container } = render(<VisualDesigner model={modelWithGhostedMember(false)} onChange={() => {}} />);
    expect(countBadges(container, 'AUX')).toBe(2);
  });

  test('collapsed: both the primary and its ghost are hidden (zero CALC badges)', () => {
    setMobile(false);
    seedAllKindsVisible();
    const { container } = render(<VisualDesigner model={modelWithGhostedMember(true)} onChange={() => {}} />);
    expect(countBadges(container, 'AUX')).toBe(0);
  });
});

// A sub-model container has no geometry of its own — it auto-fits to its
// members (ADR-024). The graph rebuild that draws it only refires on a
// STRUCTURAL model change (structureKey excludes x/y so it can't fight an
// in-progress drag), so without a live re-fit off the current React Flow node
// positions (refitSubModelContainers) the boundary freezes wherever its
// members were at the last rebuild. Auto-layout is the one member-moving
// gesture reachable from jsdom (React Flow's own pointer drag isn't) and
// exercises exactly that path: it moves members through setNodes only, with
// no structural change to retrigger the rebuild.
describe('Sub-model boundaries auto-adjust as members move (ADR-024)', () => {
  function modelWithTwoStocks() {
    return {
      stocks: [
        { id: 's1', name: 'reservoir', units: '', initialEquation: '100', subModelId: 'sm1' },
        { id: 's2', name: 'sink', units: '', initialEquation: '0', subModelId: 'sm1' },
      ],
      flows: [], auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [],
      subModels: [{ id: 'sm1', name: 'Production', color: '#3498DB', headlineVariableId: null }],
      graph: { nodes: { s1: { x: 0, y: 0 }, s2: { x: 40, y: 0 } }, subModelLayout: { sm1: { collapsed: false } } },
      experimentDefaults: {},
    };
  }

  test('auto-layout moves the members and the container re-fits around their new positions', () => {
    setMobile(false);
    // onChange is a no-op on purpose: the model prop never changes, so the
    // container can only track the move if it re-fits from live node state.
    const { container } = render(<VisualDesigner model={modelWithTwoStocks()} onChange={() => {}} />);
    const box = () => container.querySelector('.react-flow__node[data-id="subModel:sm1"]');
    const before = { width: box().style.width, height: box().style.height };
    fireEvent.click(screen.getByRole('button', { name: 'Layout' })); // opens the Layout menu (UX-14)
    fireEvent.click(screen.getByText('Tidy unpinned'));
    const after = { width: box().style.width, height: box().style.height };
    // Auto-layout stacks the two overlapping stocks apart vertically —
    // a taller, narrower box than the side-by-side one they started in.
    expect(after).not.toEqual(before);
    expect(parseFloat(after.height)).toBeGreaterThan(parseFloat(before.height));
  });

  test('auto-layout never writes a position for the container itself (it has none to store)', () => {
    setMobile(false);
    const onChange = vi.fn();
    render(<VisualDesigner model={modelWithTwoStocks()} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Layout' })); // opens the Layout menu (UX-14)
    fireEvent.click(screen.getByText('Tidy unpinned'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(Object.keys(onChange.mock.calls[0][0].graph.nodes)).toEqual(['s1', 's2']);
  });
});
