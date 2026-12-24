import { describe, test, expect, vi, afterEach } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import InspectorPanel from '../../src/ui/visual-designer/InspectorPanel.jsx';

afterEach(cleanup);

const baseModel = {
  stocks: [{ id: 's1', name: 'Population' }],
  flows: [{ id: 'f1', name: 'births', sourceStockId: null, destStockId: 's1' }],
  auxiliaries: [{ id: 'a1', name: 'birth_rate' }],
  constants: [{ id: 'c1', name: 'total_population' }],
  tableFunctions: [],
  annotations: [],
  causalLinks: [],
  backingLinks: [],
  referenceModes: [],
  evidence: [],
  graph: { nodes: {}, edges: {} },
  experimentDefaults: {},
};

const onChange = vi.fn();

test('a loop discovered outside the global catalogue can be named as a mechanism', () => {
  const onChange = vi.fn();
  const loop = { id: 'targeted', label: 'B', stableId: 'targeted-cycle', type: 'B', nodeIds: ['s1', 'f1'] };
  render(<InspectorPanel model={baseModel} selectedId={loop.stableId} selectedType="feedbackLoop" selectedLoop={loop} onChange={onChange} />);
  fireEvent.change(screen.getByLabelText('Mechanism name'), { target: { value: 'Capacity adjustment' } });
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ loopNames: { 'targeted-cycle': 'Capacity adjustment' } }));
});

// The "How this works" section (Phase 2 of the October 2026 review) is
// only rendered when the Inspector is given an `onSelect` — the canvas
// supplies it, and it is what makes the derivation tree a navigation
// control. These tests cover that wiring, which the other InspectorPanel
// tests above do not reach.
describe('InspectorPanel — How this works', () => {
  const model = {
    ...baseModel,
    stocks: [{ id: 's1', name: 'Population', units: 'people', initialEquation: '100' }],
    auxiliaries: [{ id: 'a1', name: 'birth_rate', units: '1/year', equation: 'Population / 2' }],
  };

  test('shows the section when the Inspector can select on the canvas', () => {
    render(<InspectorPanel selectedId="a1" selectedType="auxiliary" model={model} onChange={onChange} onSelect={vi.fn()} />);
    expect(screen.getByText('How this works')).toBeTruthy();
    expect(screen.getByText('How it is calculated')).toBeTruthy();
  });

  test('shows it without an onSelect too; only the names stop being links', () => {
    render(<InspectorPanel selectedId="a1" selectedType="auxiliary" model={model} onChange={onChange} />);
    expect(screen.getByText('How this works')).toBeTruthy();
    expect(screen.getByText('How it is calculated')).toBeTruthy();
  });

  test('clicking a name in the tree selects that element', () => {
    const onSelect = vi.fn();
    render(<InspectorPanel selectedId="a1" selectedType="auxiliary" model={model} onChange={onChange} onSelect={onSelect} />);
    // Scoped to the tree: the name also appears in the equation editor. "How
    // it is calculated" is open by default; the derivation root still folds.
    const tree = within(screen.getByTestId('explain-calculation'));
    fireEvent.click(tree.getByRole('button', { name: /Expand birth_rate/ }));
    fireEvent.click(tree.getByText('Population'));
    expect(onSelect).toHaveBeenCalledWith('s1', 'stock');
  });
});

describe('InspectorPanel — formula explanation', () => {
  // "How this works" now sits where the formula section used to be: under
  // the equation, replacing it. These tests pin that wiring.
  const model = {
    ...baseModel,
    stocks: [{ id: 's1', name: 'Population', units: 'people', initialEquation: '100 * 1.2' }],
    auxiliaries: [{ id: 'a1', name: 'birth_rate', units: '1/year', equation: 'Population * total_population' }],
    constants: [
      { id: 'c1', name: 'total_population', units: 'people', value: 1000, description: 'Everyone in the model.' },
    ],
  };

  test('an equation variable shows How this works under its equation', () => {
    render(<InspectorPanel selectedId="a1" selectedType="auxiliary" model={model} onChange={onChange} onSelect={vi.fn()} />);
    expect(screen.getByText('How this works')).toBeTruthy();
    expect(screen.queryByText('How this formula is built')).toBeNull();
  });

  test('a stock shows How this works for its initial value', () => {
    render(<InspectorPanel selectedId="s1" selectedType="stock" model={model} onChange={onChange} onSelect={vi.fn()} />);
    expect(screen.getByText('How this works')).toBeTruthy();
  });

  test('the desktop wiring (onSelectNode) makes the calculation names selectable', () => {
    const onSelectNode = vi.fn();
    render(<InspectorPanel selectedId="a1" selectedType="auxiliary" model={model} onChange={onChange} onSelectNode={onSelectNode} />);
    const calc = within(screen.getByTestId('explain-calculation'));
    fireEvent.click(calc.getByRole('button', { name: /Expand birth_rate/ }));
    fireEvent.click(calc.getByText('Population'));
    expect(onSelectNode).toHaveBeenCalledWith('s1', 'stock');
  });
});

describe('InspectorPanel pattern chips', () => {
  test('shows pattern chips for a flow', () => {
    render(<InspectorPanel selectedId="f1" selectedType="flow" model={baseModel} onChange={onChange} />);
    expect(screen.getByText('Pattern:')).toBeTruthy();
    expect(screen.getByText('Proportional growth/decay')).toBeTruthy();
  });

  test('clicking a pattern chip opens the slot form', () => {
    render(<InspectorPanel selectedId="f1" selectedType="flow" model={baseModel} onChange={onChange} />);
    fireEvent.click(screen.getByText('Proportional growth/decay'));
    expect(screen.getByText('Rate')).toBeTruthy();
    expect(screen.getByText('Quantity')).toBeTruthy();
  });

  test('inserting a pattern updates the equation', () => {
    render(<InspectorPanel selectedId="f1" selectedType="flow" model={baseModel} onChange={onChange} />);
    fireEvent.click(screen.getByText('Proportional growth/decay'));
    fireEvent.click(screen.getByText('Insert'));
    expect(onChange).toHaveBeenCalled();
    const patch = onChange.mock.calls[0][0];
    const flow = patch.flows.find(f => f.id === 'f1');
    expect(flow.equation).toContain('Population');
    expect(flow.equation).toMatch(/total_population|birth_rate/);
  });

  test('does not show pattern chips for a constant', () => {
    render(<InspectorPanel selectedId="c1" selectedType="constant" model={baseModel} onChange={onChange} />);
    expect(screen.queryByText('Pattern:')).toBeNull();
  });
});

// Regression (UX-19): the Name field used to commit a bare `{ name }` patch
// that bypassed renameVariableEverywhere, so retyping a variable's name
// here silently orphaned every equation that referenced the old name.
describe('InspectorPanel — Name field renames everywhere, not just the item', () => {
  afterEach(() => onChange.mockClear());

  test('renaming a stock updates the flow equation that references it', () => {
    const model = {
      ...baseModel,
      stocks: [{ id: 's1', name: 'Population', initialEquation: '100' }],
      flows: [{ id: 'f1', name: 'births', equation: '0.1 * Population', sourceStockId: null, destStockId: 's1' }],
    };
    render(<InspectorPanel selectedId="s1" selectedType="stock" model={model} onChange={onChange} />);
    fireEvent.change(screen.getByDisplayValue('Population'), { target: { value: 'Residents' } });
    expect(onChange).toHaveBeenCalled();
    const patched = onChange.mock.calls.at(-1)[0];
    expect(patched.stocks.find(s => s.id === 's1').name).toBe('Residents');
    // The whole point: the flow's equation followed the rename instead of
    // being left referencing a now-nonexistent 'Population'.
    expect(patched.flows.find(f => f.id === 'f1').equation).toBe('0.1 * Residents');
  });

  test('renaming to a name already taken by another variable is a no-op, not a collision', () => {
    const model = {
      ...baseModel,
      stocks: [{ id: 's1', name: 'Population' }],
      constants: [{ id: 'c1', name: 'birth_rate' }],
    };
    render(<InspectorPanel selectedId="s1" selectedType="stock" model={model} onChange={onChange} />);
    fireEvent.change(screen.getByDisplayValue('Population'), { target: { value: 'birth_rate' } });
    const patched = onChange.mock.calls.at(-1)[0];
    expect(patched.stocks.find(s => s.id === 's1').name).toBe('Population');
  });

  test('editing a non-name field (e.g. Units) still works exactly as before', () => {
    const model = { ...baseModel, stocks: [{ id: 's1', name: 'Population', units: 'kg' }] };
    render(<InspectorPanel selectedId="s1" selectedType="stock" model={model} onChange={onChange} />);
    fireEvent.change(screen.getByDisplayValue('kg'), { target: { value: 'people' } });
    const patched = onChange.mock.calls.at(-1)[0];
    expect(patched.stocks.find(s => s.id === 's1').units).toBe('people');
  });
});

// Regression (UX-28): a causal link's polarity used to be shown here
// read-only, baked into the "fromId → toId (+/−)" summary line — the only
// way to change it was the mouse-only badge on the canvas edge itself
// (CausalLinkEdge.jsx). A dedicated, keyboard-reachable Polarity select
// makes it editable from the Link Inspector too.
describe('InspectorPanel — Link Inspector polarity is editable (UX-28)', () => {
  afterEach(() => onChange.mockClear());

  test('shows a Polarity select seeded from the link, defaulting to "+" when unset', () => {
    const model = { ...baseModel, causalLinks: [{ id: 'cl1', fromId: 's1', toId: 'f1' }] };
    render(<InspectorPanel selectedId="cl1" selectedType="causalLink" model={model} onChange={onChange} />);
    const [polaritySelect] = screen.getAllByRole('combobox');
    expect(polaritySelect.value).toBe('+');
  });

  test('switching Polarity to "-" patches the link', () => {
    const model = { ...baseModel, causalLinks: [{ id: 'cl1', fromId: 's1', toId: 'f1', polarity: '+' }] };
    render(<InspectorPanel selectedId="cl1" selectedType="causalLink" model={model} onChange={onChange} />);
    const [polaritySelect] = screen.getAllByRole('combobox');
    fireEvent.change(polaritySelect, { target: { value: '-' } });
    const patched = onChange.mock.calls.at(-1)[0];
    expect(patched.causalLinks.find(l => l.id === 'cl1').polarity).toBe('-');
  });
});

// 4B (FN-16/ADR-034): the inferred-polarity affordance — same inference
// engine the sync step and W23 use, so all three surfaces agree.
describe('InspectorPanel — Link Inspector inferred-polarity affordance (4B)', () => {
  afterEach(() => onChange.mockClear());

  test('shows "Equation suggests" when the stored polarity contradicts a determinate inference', () => {
    const model = {
      ...baseModel,
      flows: [{ id: 'f1', name: 'births', equation: '-total_population', sourceStockId: null, destStockId: 's1' }],
      causalLinks: [{ id: 'cl1', fromId: 'c1', toId: 'f1', polarity: '+' }], // c1 = total_population, negated -> should be '-'
    };
    render(<InspectorPanel selectedId="cl1" selectedType="causalLink" model={model} onChange={onChange} />);
    expect(screen.getByText("Equation suggests '-' here")).toBeTruthy();
  });

  test('clicking Accept patches the link to the inferred polarity', () => {
    const model = {
      ...baseModel,
      flows: [{ id: 'f1', name: 'births', equation: '-total_population', sourceStockId: null, destStockId: 's1' }],
      causalLinks: [{ id: 'cl1', fromId: 'c1', toId: 'f1', polarity: '+' }],
    };
    render(<InspectorPanel selectedId="cl1" selectedType="causalLink" model={model} onChange={onChange} />);
    fireEvent.click(screen.getByText('Accept'));
    const patched = onChange.mock.calls.at(-1)[0];
    expect(patched.causalLinks.find(l => l.id === 'cl1').polarity).toBe('-');
  });

  test('shows nothing when the stored polarity already matches the inference', () => {
    const model = {
      ...baseModel,
      flows: [{ id: 'f1', name: 'births', equation: '-total_population', sourceStockId: null, destStockId: 's1' }],
      causalLinks: [{ id: 'cl1', fromId: 'c1', toId: 'f1', polarity: '-' }],
    };
    render(<InspectorPanel selectedId="cl1" selectedType="causalLink" model={model} onChange={onChange} />);
    expect(screen.queryByText(/Equation suggests/)).toBeNull();
  });

  test('shows nothing when the equation is indeterminate (product of two non-constants)', () => {
    const model = {
      ...baseModel,
      flows: [{ id: 'f1', name: 'births', equation: 'total_population * birth_rate', sourceStockId: null, destStockId: 's1' }],
      causalLinks: [{ id: 'cl1', fromId: 'c1', toId: 'f1', polarity: '-' }], // wrong, but indeterminate -> no affordance
    };
    render(<InspectorPanel selectedId="cl1" selectedType="causalLink" model={model} onChange={onChange} />);
    expect(screen.queryByText(/Equation suggests/)).toBeNull();
  });

  test('shows nothing for a link into a stock/constant target (no equation of its own)', () => {
    const model = {
      ...baseModel,
      causalLinks: [{ id: 'cl1', fromId: 'c1', toId: 's1', polarity: '+' }],
    };
    render(<InspectorPanel selectedId="cl1" selectedType="causalLink" model={model} onChange={onChange} />);
    expect(screen.queryByText(/Equation suggests/)).toBeNull();
  });
});

// Bug fix: the constant "Value" field used to be a single unconditional
// number input bound straight to item.value. For a subscripted constant,
// item.value is a per-element object -- touching that field replaced the
// whole object with Number(e.target.value) (NaN if ever left empty),
// silently destroying every element's value. It also ignored isBoolean.
describe('InspectorPanel — constant Value field respects subscripted/boolean shape', () => {
  afterEach(() => onChange.mockClear());

  function subscriptedModel() {
    return {
      ...baseModel,
      constants: [{ id: 'c1', name: 'demand', subscripts: ['region'], value: { Boston: 10, NYC: 20 } }],
      subscriptRanges: [{ id: 'region', name: 'Region', elements: ['Boston', 'NYC'] }],
    };
  }

  test('a subscripted constant renders its per-element values read-only, with no corrupting number input', () => {
    render(<InspectorPanel selectedId="c1" selectedType="constant" model={subscriptedModel()} onChange={onChange} />);
    expect(screen.getAllByText('Boston').length).toBeGreaterThan(0);
    expect(screen.getByText('10')).toBeTruthy();
    expect(screen.getAllByText('NYC').length).toBeGreaterThan(0);
    expect(screen.getByText('20')).toBeTruthy();
    // The regression itself: no numeric input anywhere that could clobber
    // item.value wholesale. Units stays a text input, so scope the query to
    // number inputs specifically.
    expect(document.querySelectorAll('input[type="number"]').length).toBe(0);
    expect(screen.getByText(/Per-element values are edited on the Design tab/)).toBeTruthy();
  });

  test('a boolean constant renders a checkbox, not a number input, and toggling never calls Number() on the value', () => {
    const model = { ...baseModel, constants: [{ id: 'c1', name: 'active', isBoolean: true, value: 0 }] };
    render(<InspectorPanel selectedId="c1" selectedType="constant" model={model} onChange={onChange} />);
    expect(document.querySelectorAll('input[type="number"]').length).toBe(0);
    const checkbox = document.querySelector('input[type="checkbox"]');
    expect(checkbox).toBeTruthy();
    expect(screen.getByText('OFF')).toBeTruthy();
    fireEvent.click(checkbox);
    expect(onChange).toHaveBeenCalled();
    const patched = onChange.mock.calls.at(-1)[0];
    expect(patched.constants.find(c => c.id === 'c1').value).toBe(1); // exact 1, never NaN
  });

  test('a plain scalar constant keeps its ordinary editable number input (no regression on the common case)', () => {
    const model = { ...baseModel, constants: [{ id: 'c1', name: 'total_population', value: 100 }] };
    render(<InspectorPanel selectedId="c1" selectedType="constant" model={model} onChange={onChange} />);
    const input = document.querySelector('input[type="number"]');
    expect(input).toBeTruthy();
    expect(input.value).toBe('100');
    fireEvent.change(input, { target: { value: '150' } });
    expect(onChange).toHaveBeenCalled();
    expect(onChange.mock.calls.at(-1)[0].constants.find(c => c.id === 'c1').value).toBe(150);
  });
});

// Regression: BackingSection (the Evidence/Assumptions UI) used to be
// declared INSIDE InspectorPanel's render body but used as JSX
// (<BackingSection .../>). InspectorPanel re-renders on every keystroke
// into any of its fields -- including this section's own inputs, since
// they round-trip through onChange like everything else -- so a brand-new
// BackingSection function identity was created every render. React treats
// that as a different component type and fully unmounts+remounts the
// subtree instead of updating it in place, tearing the "What's the
// evidence?"/"What's being assumed?" <input> out from under the user after
// every single character typed. Reported as "I DONT SEEM TO BE ABLE TO ADD
// EVIDENCE OR ASSUMPTIONS" / "IT WONT LET ME ENTER EVIDENCE" / "OR SET THE
// TYPE".
//
// A one-shot render() + isolated fireEvent.change per call (the pattern
// used elsewhere in this file) can't reproduce this -- each call re-queries
// a fresh, necessarily-attached node, which always "works" regardless of
// the bug. This needs a stateful wrapper that actually feeds onChange's
// patches back in as InspectorPanel's next model prop (as ModelDetail.jsx
// does in the real app), plus holding a SINGLE queried node reference
// across multiple sequential edits (as a user holds focus on a field while
// typing, never re-clicking between characters) -- that's what makes a
// remount-losing-the-node bug visible.
describe('InspectorPanel — Evidence/Assumptions stay editable across re-renders (regression)', () => {
  function ControlledInspector({ initialModel, ...props }) {
    const [model, setModel] = useState(initialModel);
    return <InspectorPanel model={model} onChange={setModel} {...props} />;
  }

  test('typing multiple characters into a freshly-added evidence description all land', () => {
    const model = { ...baseModel, constants: [{ id: 'c1', name: 'total_population' }] };
    render(<ControlledInspector initialModel={model} selectedId="c1" selectedType="constant" />);
    fireEvent.click(screen.getByText('+ Add evidence'));
    const input = screen.getByPlaceholderText("What's the evidence?");
    fireEvent.change(input, { target: { value: 'E' } });
    fireEvent.change(input, { target: { value: 'EC' } });
    fireEvent.change(input, { target: { value: 'ECI' } });
    fireEvent.change(input, { target: { value: 'ECIU' } });
    expect(screen.getByPlaceholderText("What's the evidence?").value).toBe('ECIU');
  });

  test('changing the evidence type dropdown after typing a description still applies', () => {
    const model = { ...baseModel, constants: [{ id: 'c1', name: 'total_population' }] };
    render(<ControlledInspector initialModel={model} selectedId="c1" selectedType="constant" />);
    fireEvent.click(screen.getByText('+ Add evidence'));
    const descInput = screen.getByPlaceholderText("What's the evidence?");
    fireEvent.change(descInput, { target: { value: 'ECIU estimate' } });
    const typeSelect = screen.getByDisplayValue('Data');
    fireEvent.change(typeSelect, { target: { value: 'literature' } });
    expect(screen.getByDisplayValue('Literature')).toBeTruthy();
    expect(screen.getByPlaceholderText("What's the evidence?").value).toBe('ECIU estimate');
  });

  test('typing multiple characters into a freshly-added assumption text all land', () => {
    const model = { ...baseModel, constants: [{ id: 'c1', name: 'total_population' }] };
    render(<ControlledInspector initialModel={model} selectedId="c1" selectedType="constant" />);
    fireEvent.click(screen.getByText('+ Add assumption'));
    const input = screen.getByPlaceholderText("What's being assumed?");
    fireEvent.change(input, { target: { value: 'L' } });
    fireEvent.change(input, { target: { value: 'Li' } });
    fireEvent.change(input, { target: { value: 'Lin' } });
    fireEvent.change(input, { target: { value: 'Linear' } });
    expect(screen.getByPlaceholderText("What's being assumed?").value).toBe('Linear');
  });
});

describe('InspectorPanel — evidence and assumption text boxes', () => {
  test('are multi-line, like the Details cards', () => {
    const model = {
      ...baseModel,
      constants: [{ id: 'c1', name: 'total_population' }],
      evidence: [{ id: 'e1', type: 'literature', description: 'Census' }],
      assumptions: [{ id: 'as1', text: 'Linear' }],
      backingLinks: [
        { id: 'bl1', recordType: 'evidence', recordId: 'e1', targetType: 'variable', targetId: 'c1' },
        { id: 'bl2', recordType: 'assumption', recordId: 'as1', targetType: 'variable', targetId: 'c1' },
      ],
    };
    render(<InspectorPanel model={model} onChange={() => {}} selectedId="c1" selectedType="constant" />);
    for (const label of ['Evidence', 'Assumption']) {
      const box = screen.getByLabelText(label);
      expect(box.tagName).toBe('TEXTAREA');
      expect(box.getAttribute('rows')).toBe('4');
    }
  });
});

describe('InspectorPanel — evidence and assumption names', () => {
  test('show a name input above the description/text', () => {
    const model = {
      ...baseModel,
      constants: [{ id: 'c1', name: 'total_population' }],
      evidence: [{ id: 'e1', name: 'Census source', type: 'literature', description: 'Census' }],
      assumptions: [{ id: 'as1', name: 'Growth shape', text: 'Linear' }],
      backingLinks: [
        { id: 'bl1', recordType: 'evidence', recordId: 'e1', targetType: 'variable', targetId: 'c1' },
        { id: 'bl2', recordType: 'assumption', recordId: 'as1', targetType: 'variable', targetId: 'c1' },
      ],
    };
    render(<InspectorPanel model={model} onChange={() => {}} selectedId="c1" selectedType="constant" />);
    expect(screen.getByLabelText('Evidence name').value).toBe('Census source');
    expect(screen.getByLabelText('Assumption name').value).toBe('Growth shape');
    expect(screen.getByLabelText('Evidence').value).toBe('Census');
    expect(screen.getByLabelText('Assumption').value).toBe('Linear');
  });

  test('the attach-existing dropdown prefers name, then content, and never leaks the id', () => {
    const model = {
      ...baseModel,
      constants: [{ id: 'c1', name: 'total_population' }],
      evidence: [
        { id: 'e1', name: 'Census source', type: 'literature', description: 'Census' },
        { id: 'e2', name: 'Other source', type: 'literature', description: 'Other' },
        { id: 'e3', type: 'literature', description: 'Unnamed' },
      ],
      backingLinks: [{ id: 'bl1', recordType: 'evidence', recordId: 'e1', targetType: 'variable', targetId: 'c1' }],
    };
    render(<InspectorPanel model={model} onChange={() => {}} selectedId="c1" selectedType="constant" />);
    const select = screen.getByLabelText('Attach existing evidence');
    // e2 has a name — show it.
    expect(select.textContent).toContain('Other source');
    // e3 has no name but a description — show that, not the id.
    expect(select.textContent).toContain('Unnamed');
    expect(select.textContent).not.toContain('e3');
    // e1 is already linked to this target, so it is not offered.
    expect(select.textContent).not.toContain('Census source');
  });
});

// The evidence record's `source` used to exist in the model but have no
// editor and no display. It is now editable beside the record, and a web
// address in it is a safe link.
describe('InspectorPanel — evidence source', () => {
  function modelWithEvidence(source) {
    return {
      ...baseModel,
      constants: [{ id: 'c1', name: 'total_population' }],
      evidence: [{ id: 'e1', name: 'Census source', type: 'literature', description: 'Census', source }],
      backingLinks: [{ id: 'bl1', recordType: 'evidence', recordId: 'e1', targetType: 'variable', targetId: 'c1' }],
    };
  }

  test('the source field is editable and patches the record', () => {
    const onChange = vi.fn();
    render(<InspectorPanel model={modelWithEvidence('')} onChange={onChange} selectedId="c1" selectedType="constant" />);
    fireEvent.change(screen.getByLabelText('Evidence source'), { target: { value: 'ONS 2025' } });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({
      evidence: [expect.objectContaining({ id: 'e1', source: 'ONS 2025' })],
    }));
  });

  test('a URL in the source renders a safe link beside the field', () => {
    render(<InspectorPanel model={modelWithEvidence('ONS 2025; https://example.com/report')} onChange={() => {}} selectedId="c1" selectedType="constant" />);
    const link = screen.getByRole('link', { name: 'https://example.com/report' });
    expect(link.getAttribute('href')).toBe('https://example.com/report');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer nofollow');
  });

  test('an unsafe scheme is never turned into a link', () => {
    render(<InspectorPanel model={modelWithEvidence('javascript:alert(1)')} onChange={() => {}} selectedId="c1" selectedType="constant" />);
    expect(screen.queryAllByRole('link').some(link => /^javascript:/i.test(link.getAttribute('href') || ''))).toBe(false);
  });
});

// BackingSection's reciprocal "Open in Details" jump icon (IconLink) — lets
// an evidence/assumption chip shown here open that same record's own card
// on the Details tab's Evidence/Assumptions list (FormsEditor.jsx), instead
// of only being editable inline from wherever it happens to be attached.
describe('InspectorPanel — BackingSection "Open in Details" jump icon', () => {
  afterEach(() => onChange.mockClear());

  function modelWithEvidence() {
    return {
      ...baseModel,
      constants: [{ id: 'c1', name: 'total_population' }],
      evidence: [{ id: 'ev1', type: 'data', description: 'Census figure' }],
      backingLinks: [{ id: 'bl1', recordType: 'evidence', recordId: 'ev1', targetType: 'variable', targetId: 'c1' }],
    };
  }

  test('absent when onSwitchToForms is not provided', () => {
    render(<InspectorPanel selectedId="c1" selectedType="constant" model={modelWithEvidence()} onChange={onChange} />);
    expect(screen.queryByLabelText('Open evidence in Details')).toBeNull();
  });

  test('clicking it calls onSwitchToForms with the evidence record\'s id', () => {
    const onSwitchToForms = vi.fn();
    render(<InspectorPanel selectedId="c1" selectedType="constant" model={modelWithEvidence()} onChange={onChange} onSwitchToForms={onSwitchToForms} />);
    fireEvent.click(screen.getByLabelText('Open evidence in Details'));
    expect(onSwitchToForms).toHaveBeenCalledWith('ev1');
  });

  test('clicking it for an assumption calls onSwitchToForms with the assumption record\'s id', () => {
    const onSwitchToForms = vi.fn();
    const model = {
      ...baseModel,
      constants: [{ id: 'c1', name: 'total_population' }],
      assumptions: [{ id: 'as1', text: 'Growth stays linear', contested: false }],
      backingLinks: [{ id: 'bl1', recordType: 'assumption', recordId: 'as1', targetType: 'variable', targetId: 'c1' }],
    };
    render(<InspectorPanel selectedId="c1" selectedType="constant" model={model} onChange={onChange} onSwitchToForms={onSwitchToForms} />);
    fireEvent.click(screen.getByLabelText('Open assumption in Details'));
    expect(onSwitchToForms).toHaveBeenCalledWith('as1');
  });
});

describe('InspectorPanel — per-element backing', () => {
  test('new evidence is attached to the chosen element', () => {
    const onChange = vi.fn();
    const m = {
      ...baseModel,
      subscriptRanges: [{ id: 'r', name: 'Region', elements: ['East', 'West'] }],
      stocks: [{ ...baseModel.stocks[0], subscripts: ['r'] }],
      evidence: [], assumptions: [], backingLinks: [],
    };
    render(<InspectorPanel selectedId="s1" selectedType="stock" model={m} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Backing element'), { target: { value: 'East' } });
    fireEvent.click(screen.getByText('+ Add evidence'));
    const next = onChange.mock.calls[0][0];
    expect(next.backingLinks).toHaveLength(1);
    expect(next.backingLinks[0]).toMatchObject({ targetId: 's1', targetType: 'stock', element: 'East' });
  });

  test('an existing link on an element says which element it is for', () => {
    const m = {
      ...baseModel,
      subscriptRanges: [{ id: 'r', name: 'Region', elements: ['East', 'West'] }],
      stocks: [{ ...baseModel.stocks[0], subscripts: ['r'] }],
      evidence: [{ id: 'e1', type: 'data', description: 'East sales' }],
      assumptions: [],
      backingLinks: [{ id: 'b1', recordType: 'evidence', recordId: 'e1', targetType: 'stock', targetId: 's1', element: 'East' }],
    };
    render(<InspectorPanel selectedId="s1" selectedType="stock" model={m} onChange={() => {}} />);
    expect(screen.getByText('For East')).toBeTruthy();
    expect(screen.getByDisplayValue('East sales')).toBeTruthy();
  });
});

describe('InspectorPanel — ghost list', () => {
  const model = {
    ...baseModel,
    graph: { nodes: { s1: { x: 0, y: 0 }, a1: { x: 400, y: 0 } }, ghosts: [{ id: 'g1', variableId: 'a1', x: 20, y: 10 }] },
  };
  test('lists a variable\'s ghosts and goes to the clicked one', () => {
    const onReveal = vi.fn();
    render(<InspectorPanel model={model} selectedId="a1" selectedType="auxiliary" onChange={vi.fn()} onReveal={onReveal} />);
    expect(screen.getByText('1 ghost')).toBeTruthy();
    fireEvent.click(screen.getByTestId('ghost-row'));
    expect(onReveal).toHaveBeenCalledWith('ghost:g1');
    expect(screen.getByTestId('ghost-row').textContent).toContain('next to Population');
  });
  test('nothing is shown for a variable without ghosts', () => {
    render(<InspectorPanel model={model} selectedId="s1" selectedType="stock" onChange={vi.fn()} onReveal={vi.fn()} />);
    expect(screen.queryByTestId('ghost-list')).toBeNull();
  });
});

describe('InspectorPanel — phone header', () => {
  const props = { selectedId: 's1', selectedType: 'stock', model: baseModel, onChange: vi.fn(), onReveal: vi.fn(), onShowInExplorer: vi.fn(), onExplore: vi.fn(), onRequestRename: vi.fn(), onOpenMenu: vi.fn() };

  test('icon-only buttons keep their names and Rename is dropped', () => {
    render(<InspectorPanel {...props} isMobile />);
    const row = screen.getByTestId('inspector-actions');
    for (const name of ['Locate', 'Show in Explorer', 'Explore connections', 'More']) {
      const btn = within(row).getByRole('button', { name });
      expect(btn.textContent).toBe('');
      expect(btn.getAttribute('title')).toBe(name);
    }
    expect(within(row).queryByRole('button', { name: 'Rename' })).toBeNull();
    expect(within(row).getByText('STOCK')).toBeTruthy();
    expect(screen.getByText('Variable Inspector')).toBeTruthy();
  });

  test('desktop keeps text labels, Rename and the visible heading', () => {
    render(<InspectorPanel {...props} />);
    const row = screen.getByTestId('inspector-actions');
    expect(within(row).getByRole('button', { name: 'Rename' }).textContent).toBe('Rename');
    expect(within(row).getByRole('button', { name: 'Locate' }).textContent).toBe('Locate');
  });
});
