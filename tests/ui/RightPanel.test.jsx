import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';
import { toggleViewOption, closeViewMenu } from './viewMenuHelpers.js';

// Design-panel-consolidation sprint, Step 1 — the unified right panel
// (RightPanel.jsx: Model/Variable tabs) that replaced InspectorPanel's bare
// mount plus the floating "Analysis" pill (AnalysisPanel.jsx, now retired —
// its own coverage lived in AnalysisPanel.test.jsx, since deleted; the
// Health/Coverage/Leverage assertions that test made live here instead,
// against the new ModelTab.jsx composition).

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
});
afterEach(() => {
  cleanup();
  try { localStorage.clear(); } catch { /* ignore */ }
});

function rightPanel(container) {
  // The right panel is the sibling of the canvas area (`.react-flow`'s
  // ancestor) docked on the right — its own two tabs are the most stable
  // anchor to scope from.
  return within(screen.getByRole('tablist', { name: 'Right panel' }).parentElement);
}

function modelWithContent(overrides = {}) {
  return {
    id: 'rp-test',
    stocks: [{ id: 's1', name: 'reservoir', units: '', initialEquation: '100', description: '' }],
    flows: [{ id: 'f1', name: 'outflow', units: '', equation: 'reservoir * rate', sourceStockId: 's1', destStockId: null, description: '' }],
    auxiliaries: [{ id: 'a1', name: 'rate', units: '', equation: '0.1', description: '' }],
    constants: [{ id: 'c1', name: 'cap', units: '', value: 200, description: '' }],
    tableFunctions: [], causalLinks: [], backingLinks: [], referenceModes: [],
    graph: { nodes: {}, edges: {} }, experimentDefaults: {},
    ...overrides,
  };
}

describe('RightPanel — Model tab', () => {
  test('Basis opens the selected link and navigates to its formula, using table-function names', () => {
    const onSwitchToForms = vi.fn();
    const base = modelWithContent();
    const model = modelWithContent({
      flows: [{ ...base.flows[0], equation: 'LOOKUP("Cost curve", reservoir)' }],
      tableFunctions: [{ id: 'private-table-id', name: 'Cost curve', xyData: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }],
      causalLinks: [{ id: 'cl1', fromId: 'private-table-id', toId: 'f1', polarity: '+' }],
    });
    const { container } = render(<VisualDesigner model={model} onChange={() => {}} onSwitchToForms={onSwitchToForms} />);
    const panel = rightPanel(container);
    if (!panel.queryByRole('button', { name: 'Expand Links' })) {
      toggleViewOption(/^Causal links/);
      closeViewMenu();
    }
    fireEvent.click(panel.getByRole('button', { name: 'Expand Links' }));
    expect(panel.getByRole('table', { name: 'Causal links' }).textContent).toContain('Cost curve');
    expect(panel.getByRole('table', { name: 'Causal links' }).textContent).not.toContain('private-table-id');
    fireEvent.click(panel.getByRole('button', { name: 'Equation dependency' }));
    expect(panel.getByText('Link Inspector')).toBeTruthy();
    fireEvent.click(panel.getByRole('button', { name: 'Open outflow: Main equation in Details' }));
    expect(onSwitchToForms).toHaveBeenCalledWith('f1', expect.objectContaining({ field: 'equation', spans: [{ start: 7, end: 19 }] }));
  });

  test('shows Health and Coverage as stacked sections, each with a badge', () => {
    const { container } = render(<VisualDesigner model={modelWithContent()} onChange={() => {}} />);
    const panel = rightPanel(container);
    expect(panel.getByText('Health')).toBeTruthy();
    expect(panel.getByText('Coverage')).toBeTruthy();
    // Every variable here has empty units → Health has at least one warning.
    const healthSection = panel.getByText('Health').closest('button');
    expect(within(healthSection).getByText(/^\d+$/)).toBeTruthy();
  });

  test('Model tab is the default scope — Model tab is selected, Variable tab is not', () => {
    const { container } = render(<VisualDesigner model={modelWithContent()} onChange={() => {}} />);
    const panel = rightPanel(container);
    expect(panel.getByRole('tab', { name: 'Model' }).getAttribute('aria-selected')).toBe('true');
    expect(panel.getByRole('tab', { name: 'Variable' }).getAttribute('aria-selected')).toBe('false');
  });

  test('Coverage badge reflects the unbacked count', () => {
    const { container } = render(<VisualDesigner model={modelWithContent()} onChange={() => {}} />);
    const panel = rightPanel(container);
    // Nothing in modelWithContent() has a backingLink — every coverage item is unbacked.
    const coverageBadgeHost = panel.getByText('Coverage').closest('button');
    expect(within(coverageBadgeHost).getByText(/^\d+$/).textContent).not.toBe('0');
  });

  test('Readability sits in the Model tab and opens to the description count', () => {
    const { container } = render(<VisualDesigner model={modelWithContent()} onChange={() => {}} />);
    const panel = rightPanel(container);
    expect(panel.getByText('Readability')).toBeTruthy();
    // Nothing in modelWithContent() is described, and nothing nests deeply.
    fireEvent.click(panel.getByRole('button', { name: 'Expand Readability' }));
    expect(panel.getByText('0 of 4 variables have a description.')).toBeTruthy();
  });

  test('a readability note appears once — Health points at the Readability section', () => {
    const base = modelWithContent();
    const model = modelWithContent({
      auxiliaries: [{ ...base.auxiliaries[0], equation: '(a + b) * (c + d * (e + f))' }],
      constants: ['a', 'b', 'c', 'd', 'e', 'f'].map(n => ({ id: `c_${n}`, name: n, units: '', value: 1, description: 'a number' })),
    });
    const { container } = render(<VisualDesigner model={model} onChange={() => {}} />);
    const panel = rightPanel(container);
    fireEvent.click(panel.getByRole('button', { name: 'Expand Readability' }));
    // Listed in the Readability section, and NOT again under Health. Both
    // spellings of the finding ("nests 4 levels deep") would match here.
    expect(panel.getAllByText(/nests 4 levels deep/)).toHaveLength(1);
    // Health still accounts for it, and says where it is.
    expect(panel.getByRole('button', { name: /readability note/ })).toBeTruthy();
  });

  test('Coverage explores the variable and returns to the originating Model section', () => {
    const { container } = render(<VisualDesigner model={modelWithContent()} onChange={() => {}} />);
    const panel = rightPanel(container);
    // Model sections start collapsed (#228), so open Coverage first.
    fireEvent.click(panel.getByRole('button', { name: 'Expand Coverage' }));
    fireEvent.click(panel.getByText('reservoir'));
    const focus = within(screen.getByRole('dialog', { name: 'Model panel Focus' }));
    expect(focus.getByText('Variable Inspector')).toBeTruthy();
    expect(focus.getByDisplayValue('reservoir')).toBeTruthy();
    fireEvent.click(focus.getByRole('button', { name: 'Return to Coverage' }));
    expect(panel.getByRole('tab', { name: 'Model' }).getAttribute('aria-selected')).toBe('true');
    expect(panel.getByRole('button', { name: 'Collapse Coverage' })).toBeTruthy();
  });
});

describe('RightPanel — Model/Variable scope switching', () => {
  test('returning from a selected loop preserves the open list, filters, path and scroll', () => {
    const base = modelWithContent();
    const model = modelWithContent({ auxiliaries: [{ ...base.auxiliaries[0], equation: 'reservoir * 0.1' }] });
    const { container } = render(<VisualDesigner model={model} onChange={() => {}} />);
    const panel = rightPanel(container);
    if (!panel.queryByRole('button', { name: 'Expand Loops' })) {
      toggleViewOption(/^Causal links/);
      closeViewMenu();
    }
    fireEvent.click(panel.getByRole('button', { name: 'Expand Loops' }));
    fireEvent.click(panel.getByRole('button', { name: /Advanced: structural cycles/ }));
    fireEvent.change(panel.getByRole('searchbox', { name: 'Search structural cycles' }), { target: { value: 'no catalogue matches' } });
    fireEvent.change(panel.getByRole('combobox', { name: 'Loops through' }), { target: { value: 's1' } });
    const loop = panel.getByRole('button', { name: /^reservoir → rate → outflow · [RB]\d+$/ });
    const label = 'reservoir → rate → outflow';
    fireEvent.click(panel.getByRole('button', { name: `Expand ${label}'s full path` }));
    const modelPanel = panel.getByRole('tabpanel', { name: 'Model inspector' });
    modelPanel.scrollTop = 120;
    fireEvent.scroll(modelPanel);
    fireEvent.click(loop);
    expect(panel.getByText('Loop Inspector')).toBeTruthy();
    expect(panel.queryByRole('searchbox', { name: 'Search structural cycles' })).toBeNull();
    // Simulate a browser losing the scroll offset while display:none.
    modelPanel.scrollTop = 0;
    fireEvent.click(panel.getByRole('tab', { name: 'Model' }));
    expect(panel.getByRole('button', { name: 'Collapse Loops' })).toBeTruthy();
    expect(panel.getByRole('searchbox', { name: 'Search structural cycles' }).value).toBe('no catalogue matches');
    expect(panel.getByRole('combobox', { name: 'Loops through' }).value).toBe('s1');
    expect(panel.getByRole('button', { name: `Collapse ${label}'s full path` })).toBeTruthy();
    expect(modelPanel.scrollTop).toBe(120);
    // The preserved list still receives current selection, rather than a snapshot.
    fireEvent.click(panel.getByRole('button', { name: loop.textContent }));
    expect(panel.getByText('Loop Inspector')).toBeTruthy();
  });

  test('selecting a node on the canvas (via VariableExplorer) switches scope to Variable', () => {
    const { container } = render(<VisualDesigner model={modelWithContent()} onChange={() => {}} />);
    const panel = rightPanel(container);
    fireEvent.click(screen.getByLabelText('Open reservoir details'));
    expect(panel.getByRole('tab', { name: 'Variable' }).getAttribute('aria-selected')).toBe('true');
  });

  test('clicking empty canvas switches scope back to Model', () => {
    const { container } = render(<VisualDesigner model={modelWithContent()} onChange={() => {}} />);
    const panel = rightPanel(container);
    fireEvent.click(screen.getByLabelText('Open reservoir details'));
    expect(panel.getByRole('tab', { name: 'Variable' }).getAttribute('aria-selected')).toBe('true');
    // React Flow's own pane element carries this class.
    fireEvent.click(container.querySelector('.react-flow__pane'));
    expect(panel.getByRole('tab', { name: 'Model' }).getAttribute('aria-selected')).toBe('true');
  });

  test('clicking the Variable/Model tabs manually switches scope without needing a selection', () => {
    const { container } = render(<VisualDesigner model={modelWithContent()} onChange={() => {}} />);
    const panel = rightPanel(container);
    fireEvent.click(panel.getByRole('tab', { name: 'Variable' }));
    expect(panel.getByRole('tab', { name: 'Variable' }).getAttribute('aria-selected')).toBe('true');
    expect(panel.getByText('Select a node to edit its properties.')).toBeTruthy();
    fireEvent.click(panel.getByRole('tab', { name: 'Model' }));
    expect(panel.getByRole('tab', { name: 'Model' }).getAttribute('aria-selected')).toBe('true');
    expect(panel.getByText('Health')).toBeTruthy();
  });
});

describe('RightPanel — resize and per-model width persistence', () => {
  function firePointer(el, type, init) {
    fireEvent(el, new window.MouseEvent(type, { bubbles: true, cancelable: true, composed: true, ...init }));
  }
  function widthOf(container) {
    // The resize handle's own parent is the width-bearing wrapper (same
    // idiom VisualDesignerResize.test.jsx already uses for the Inspector's
    // predecessor handle).
    return parseInt(screen.getByRole('separator', { name: /inspector/i }).parentElement.style.width, 10);
  }

  test('defaults to ~360px', () => {
    const { container } = render(<VisualDesigner model={modelWithContent()} onChange={() => {}} />);
    expect(widthOf(container)).toBe(360);
  });

  test('dragging past the min (300px) clamps there, not below', () => {
    const { container } = render(<VisualDesigner model={modelWithContent()} onChange={() => {}} />);
    const handle = screen.getByRole('separator', { name: /inspector/i });
    firePointer(handle, 'pointerdown', { clientX: 500 });
    firePointer(handle, 'pointermove', { clientX: 5000 }); // moving right shrinks it (handle is on the left edge)
    expect(widthOf(container)).toBe(300);
    firePointer(handle, 'pointerup', { clientX: 5000 });
  });

  test('width persists per model — drag, then remount with the same model.id, width is restored', () => {
    const model = modelWithContent({ id: 'rp-persist-test' });
    const { container, unmount } = render(<VisualDesigner model={model} onChange={() => {}} />);
    const handle = screen.getByRole('separator', { name: /inspector/i });
    firePointer(handle, 'pointerdown', { clientX: 500 });
    firePointer(handle, 'pointermove', { clientX: 440 }); // moving left grows it by 60
    firePointer(handle, 'pointerup', { clientX: 440 });
    expect(widthOf(container)).toBe(420);
    unmount();

    const { container: container2 } = render(<VisualDesigner model={model} onChange={() => {}} />);
    expect(widthOf(container2)).toBe(420); // restored, not the 360px default
  });

  test('a different model.id does not inherit another model\'s saved width', () => {
    const modelA = modelWithContent({ id: 'rp-model-a' });
    const { unmount } = render(<VisualDesigner model={modelA} onChange={() => {}} />);
    const handle = screen.getByRole('separator', { name: /inspector/i });
    firePointer(handle, 'pointerdown', { clientX: 500 });
    firePointer(handle, 'pointermove', { clientX: 400 }); // grows by 100 -> 460
    firePointer(handle, 'pointerup', { clientX: 400 });
    unmount();

    const modelB = modelWithContent({ id: 'rp-model-b' });
    const { container: containerB } = render(<VisualDesigner model={modelB} onChange={() => {}} />);
    expect(widthOf(containerB)).toBe(360); // model B's own default, untouched by model A's drag
  });
});
