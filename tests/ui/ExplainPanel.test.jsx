import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { ExplainVariableBody, ExplainSubModelBody, ExplainSection, ExplainSubModelSection } from '../../src/ui/visual-designer/panels/ExplainPanel.jsx';
import { explainVariable, explainSubModel } from '../../src/engine/modelExplanation.js';

// explainVariable is wrapped so the test can count how many times the
// explanation is actually computed — the whole point of the content
// token is that a canvas drag does NOT recompute it.
vi.mock('../../src/engine/modelExplanation.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, explainVariable: vi.fn(actual.explainVariable) };
});
import { explainVariable as spiedExplainVariable } from '../../src/engine/modelExplanation.js';
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function model() {
  return {
    name: 'Energy pathways',
    stocks: [
      { id: 's_cap', name: 'Capacity', units: 'GW', initialEquation: '10', subModelId: 'sm_supply' },
      { id: 's_dem', name: 'Demand', units: 'GW', initialEquation: '8', subModelId: 'sm_supply' },
    ],
    flows: [
      { id: 'f_build', name: 'Build rate', units: 'GW/year', equation: '"Base rate"', sourceStockId: 's_cap', destStockId: 's_dem', subModelId: 'sm_supply' },
    ],
    auxiliaries: [
      { id: 'a_util', name: 'Utilisation', units: '1', equation: 'Capacity * "Base rate"' },
    ],
    constants: [
      { id: 'c_base', name: 'Base rate', units: 'GW/year', value: 2 },
    ],
    subModels: [{ id: 'sm_supply', name: 'Supply', color: '#336699' }],
    causalLinks: [
      { id: 'cl_1', fromId: 's_cap', toId: 'f_build', polarity: '+' },
    ],
    goals: [
      { id: 'g_1', label: 'Capacity above 40', variableId: 's_cap', metric: 'stock final', operator: '>', target: 40 },
    ],
    evidence: [
      { id: 'e_1', type: 'data', description: 'Historical capacity data', source: 'National Grid' },
    ],
    backingLinks: [
      { id: 'bl_1', recordType: 'evidence', recordId: 'e_1', targetType: 'stock', targetId: 's_cap' },
    ],
    experimentDefaults: { stopTime: 100, dt: 0.25, integrationMethod: 'rk4', seed: 42, timeUnit: 'years' },
  };
}

describe('ExplainVariableBody', () => {
  test('headings follow one ladder: part labels sit below the section title, names above their details', () => {
    const m = model();
    render(<ExplainSection model={m} variableId="a_util" onSelect={vi.fn()} />);
    const px = (el) => parseFloat(el.style.fontSize);
    const sectionTitle = screen.getByText('How this works');
    const partLabel = screen.getByText('How it is calculated');
    const name = screen.getByRole('button', { name: 'Utilisation' });
    const equation = screen.getByText(/Capacity \* "Base rate"/);
    // The uppercase part label must be smaller than the section title it
    // belongs to (caps + letterspacing read larger than mixed case).
    expect(px(partLabel)).toBeLessThan(px(sectionTitle));
    // A variable's name anchors its row; its equation is a smaller detail,
    // indented under the name rather than the chevron.
    expect(px(name)).toBeGreaterThan(px(equation));
    expect(parseFloat(equation.style.paddingLeft)).toBeGreaterThan(0);
  });

  test('How it is calculated is open by default; its parts still fold', () => {
    const m = model();
    render(<ExplainVariableBody explanation={explainVariable(m, 'a_util')} onSelect={vi.fn()} />);
    // The primary section is open: the variable's name and equation show.
    expect(screen.getByText('How it is calculated')).toBeTruthy();
    expect(screen.getByText('Utilisation')).toBeTruthy();
    expect(screen.getByText(/Capacity \* "Base rate"/)).toBeTruthy();
    // But the parts underneath are folded away.
    expect(screen.queryByText('Capacity')).toBeNull();
  });

  test('the derivation tree expands one level at a time', () => {
    const m = model();
    render(<ExplainVariableBody explanation={explainVariable(m, 'a_util')} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Expand Utilisation/ }));
    expect(screen.getByText('Capacity')).toBeTruthy();
    expect(screen.getByText('Base rate')).toBeTruthy();
  });

  test('shows the value of a constant', () => {
    const m = model();
    render(<ExplainVariableBody explanation={explainVariable(m, 'c_base')} onSelect={vi.fn()} />);
    expect(screen.getByText('= 2')).toBeTruthy();
  });

  // The tree is a navigation control, not a picture: clicking a name
  // selects that element on the canvas.
  test('clicking a name in the tree selects that element', () => {
    const m = model();
    const onSelect = vi.fn();
    render(<ExplainVariableBody explanation={explainVariable(m, 'a_util')} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('button', { name: /Expand Utilisation/ }));
    fireEvent.click(screen.getByText('Capacity'));
    expect(onSelect).toHaveBeenCalledWith('s_cap', 'stock');
  });

  test('shows what depends on the variable, once opened', () => {
    const m = model();
    render(<ExplainVariableBody explanation={explainVariable(m, 's_cap')} onSelect={vi.fn()} />);
    expect(screen.getByText('Used by')).toBeTruthy();
    expect(screen.queryByText(/Utilisation/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Expand Used by/ }));
    expect(screen.getByText(/Utilisation/)).toBeTruthy();
  });

  test('shows the goals that measure it, once opened', () => {
    const m = model();
    render(<ExplainVariableBody explanation={explainVariable(m, 's_cap')} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Expand Goals/ }));
    expect(screen.getByTestId('explain-goals').textContent).toContain('Capacity above 40');
  });

  // A goal and a reference mode refer to a variable but do not USE it —
  // a goal measures it. Listing a goal under "Used by" would read as
  // though the goal consumed the variable's value.
  test('does not list a goal as something that uses the variable', () => {
    const m = model();
    render(<ExplainVariableBody explanation={explainVariable(m, 's_cap')} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Expand Used by/ }));
    const usedBy = screen.getByTestId('explain-used-by');
    expect(usedBy.textContent).toContain('Utilisation');
    expect(usedBy.textContent).not.toContain('Capacity above 40');
  });

  test('does not list the feedback loops it sits in; the Design canvas shows those', () => {
    const m = model();
    m.flows.push({ id: 'f_retire', name: 'Retirement', units: 'GW/year', equation: '"Base rate" / 2', sourceStockId: 's_dem', destStockId: 's_cap' });
    render(<ExplainVariableBody explanation={explainVariable(m, 's_cap')} onSelect={vi.fn()} />);
    expect(screen.queryByTestId('explain-loops')).toBeNull();
  });

  test('does not repeat evidence; Backing owns it', () => {
    const m = model();
    render(<ExplainVariableBody explanation={explainVariable(m, 's_cap')} onSelect={vi.fn()} />);
    expect(screen.queryByTestId('explain-evidence')).toBeNull();
  });

  test('with no explanation it says so', () => {
    render(<ExplainVariableBody explanation={null} onSelect={vi.fn()} />);
    expect(screen.getByText(/Select something to see how it works/)).toBeTruthy();
  });
});

describe('ExplainSubModelBody', () => {
  test('shows the stocks it holds and what moves them', () => {
    const m = model();
    render(<ExplainSubModelBody explanation={explainSubModel(m, 'sm_supply')} onSelect={vi.fn()} />);
    const holds = screen.getByTestId('explain-holds');
    expect(holds.textContent).toContain('Capacity');
    expect(holds.textContent).toContain('Build rate');
  });

  // The boundary is the point of the whole thing: what the sub-model
  // takes in, and what it feeds to the outside.
  test('shows what it takes in from outside', () => {
    const m = model();
    render(<ExplainSubModelBody explanation={explainSubModel(m, 'sm_supply')} onSelect={vi.fn()} />);
    const into = screen.getByTestId('explain-boundary-in');
    expect(into.textContent).toContain('Base rate');
    expect(into.textContent).toContain('via equation');
  });

  test('shows what it feeds to the outside', () => {
    const m = model();
    render(<ExplainSubModelBody explanation={explainSubModel(m, 'sm_supply')} onSelect={vi.fn()} />);
    const out = screen.getByTestId('explain-boundary-out');
    expect(out.textContent).toContain('Capacity');
    expect(out.textContent).toContain('via equation');
  });

  test('says so when the sub-model is self-contained', () => {
    const m = model();
    m.auxiliaries = [];
    m.constants = [];
    m.causalLinks = [];
    m.goals = [];
    m.evidence = [];
    m.backingLinks = [];
    m.stocks[1].subModelId = null;
    m.flows[0].subModelId = null;
    render(<ExplainSubModelBody explanation={explainSubModel(m, 'sm_supply')} onSelect={vi.fn()} />);
    expect(screen.getByTestId('explain-boundary-in').textContent).toContain('self-contained');
  });

  test('shows the evidence coverage of its members', () => {
    const m = model();
    render(<ExplainSubModelBody explanation={explainSubModel(m, 'sm_supply')} onSelect={vi.fn()} />);
    expect(screen.getByTestId('explain-evidence').textContent).toContain('of 3 members backed');
  });
});

describe('ExplainSection', () => {
  test('renders a collapsible section titled "How this works"', () => {
    const m = model();
    render(<ExplainSection model={m} variableId="a_util" onSelect={vi.fn()} />);
    expect(screen.getByText('How this works')).toBeTruthy();
  });

  // The View menu already has a fold button per sub-model whose accessible
  // name is "Collapse <name>". A section titled just "<name>" answers to
  // the same name — two different controls with one name, which breaks
  // voice control and every test that asks for that button. This was a
  // real failure, caught by VisualDesignerSubModels.test.jsx.
  test('no control answers to the bare "Collapse <sub-model name>"', () => {
    render(<ExplainSubModelSection model={model()} subModelId="sm_supply" onSelect={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Collapse Supply' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Expand Supply' })).toBeNull();
    expect(screen.getByRole('button', { name: /Expand Supply — how it works/ })).toBeTruthy();
  });

  // Sub-model cards start closed: nothing about the sub-model is worked
  // out until someone opens it, so a model with many sub-models opens fast.
  test('a sub-model card is closed by default and only explains itself when opened', () => {
    render(<ExplainSubModelSection model={model()} subModelId="sm_supply" onSelect={vi.fn()} />);
    expect(screen.getByRole('button', { name: /Expand Supply — how it works/ }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText(/Feedback loops/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Expand Supply — how it works/ }));
    expect(screen.getByRole('button', { name: /Collapse Supply — how it works/ })).toBeTruthy();
  });

  test('renders nothing for an unknown variable', () => {
    const { container } = render(<ExplainSection model={model()} variableId="nope" onSelect={vi.fn()} />);
    expect(container.innerHTML).toBe('');
  });

  // The Inspector re-renders on every frame of a canvas drag, and the
  // explanation runs the loop detection over the causal-link graph —
  // 33 ms per frame on a 300-variable model. A drag replaces
  // model.graph but keeps the same variable arrays, so the explanation
  // must NOT be recomputed for it.
  test('a canvas drag does not recompute the explanation', () => {
    const m = model();
    const { rerender } = render(<ExplainSection model={m} variableId="a_util" onSelect={vi.fn()} />);
    const callsAfterFirstRender = spiedExplainVariable.mock.calls.length;

    // The same structure, moved on the canvas.
    const dragged = { ...m, graph: { nodes: { moved: { x: 10, y: 20 } }, edges: [] } };
    rerender(<ExplainSection model={dragged} variableId="a_util" onSelect={vi.fn()} />);

    expect(spiedExplainVariable.mock.calls.length).toBe(callsAfterFirstRender);
  });

  test('a structural change DOES recompute the explanation', () => {
    const m = model();
    const { rerender } = render(<ExplainSection model={m} variableId="a_util" onSelect={vi.fn()} />);
    const callsAfterFirstRender = spiedExplainVariable.mock.calls.length;

    // The same variables, but one of them edited — a new array.
    const edited = { ...m, auxiliaries: m.auxiliaries.map(a => ({ ...a })) };
    rerender(<ExplainSection model={edited} variableId="a_util" onSelect={vi.fn()} />);

    expect(spiedExplainVariable.mock.calls.length).toBeGreaterThan(callsAfterFirstRender);
  });
});
