import { describe, test, expect, afterEach, vi } from 'vitest';
import { makeModel, makeStock, makeFlow, makeAuxiliary } from '../helpers/builders.js';
import { useState } from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import FormsEditor from '../../src/ui/editors/FormsEditor.jsx';

afterEach(cleanup);

// useMediaQuery reads window.matchMedia; jsdom has none by default, so the
// component sees desktop. This lets a test force the phone layout.
const originalMatchMedia = window.matchMedia;
function setMobile(isMobile) {
  window.matchMedia = query => ({
    matches: isMobile && query.includes('640px'),
    media: query,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  });
}
afterEach(() => { window.matchMedia = originalMatchMedia; });

// FormsEditor defaults to the 'stocks' tab (no focusVariableId), and the
// Name field sits in the card's always-visible header row (not gated behind
// expanding the card) — see FormsEditor.jsx's renderCards. One stock keeps
// exactly one "Name"-labelled input on screen at a time.
function baseModel() {
  return makeModel({
    stocks: [makeStock({ id: 's1', name: 'reservoir', initialEquation: '100', nonNegative: false, description: '' })],
    flows: [makeFlow({ id: 'f1', name: 'outflow', equation: 'reservoir * rate', sourceStockId: 's1', biflow: false, description: '' })],
    auxiliaries: [makeAuxiliary({ id: 'a1', name: 'rate', equation: '0.1', description: '' })],
  });
}

function ControlledFormsEditor({ initialModel, ...props }) {
  const [model, setModel] = useState(initialModel);
  return <FormsEditor model={model} onChange={setModel} {...props} />;
}

function expandRecords() {
  for (const b of screen.queryAllByLabelText(/^Expand (evidence|assumption)$/)) fireEvent.click(b);
}

function Live({ initial }) {
  const [model, setModel] = useState(initial);
  return <FormsEditor model={model} onChange={setModel} />;
}

function cardNames() {
  return screen.getAllByLabelText('Name').map(i => i.value);
}

function withSubModels() {
  return {
    ...baseModel(),
    subModels: [{ id: 'sm1', name: 'Water', color: '#3498DB' }, { id: 'sm2', name: 'Demand', color: '#E74C3C' }],
    stocks: [
      { id: 's1', name: 'reservoir', units: '', initialEquation: '100', subModelId: 'sm1' },
      { id: 's2', name: 'customers', units: '', initialEquation: '10', subModelId: 'sm2' },
      { id: 's3', name: 'cash', units: '', initialEquation: '0' },
    ],
  };
}

describe('FormsEditor Name field', () => {
  test('typing a new name does not commit until blur/Enter (no live rename-on-keystroke)', () => {
    const calls = [];
    render(<FormsEditor model={baseModel()} onChange={m => calls.push(m)} />);
    const input = screen.getByLabelText('Name');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'r' } }); // intermediate keystroke, not committed
    expect(calls).toHaveLength(0); // draft updates locally without touching the model
    expect(input.value).toBe('r');
  });

  test('committing a name that collides with another existing variable is rejected with an inline error', () => {
    const calls = [];
    render(<FormsEditor model={baseModel()} onChange={m => calls.push(m)} />);
    const input = screen.getByLabelText('Name');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'rate' } }); // collides with the existing auxiliary 'rate'
    fireEvent.blur(input);
    expect(calls).toHaveLength(0);
    expect(screen.getByLabelText('Name').value).toBe('reservoir'); // reverted
    expect(screen.getByText(/already used by another variable/)).toBeTruthy();
  });

  test('committing a non-colliding rename propagates to referencing equations', () => {
    const calls = [];
    render(<FormsEditor model={baseModel()} onChange={m => calls.push(m)} />);
    const input = screen.getByLabelText('Name');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'tank' } });
    fireEvent.blur(input);
    expect(calls).toHaveLength(1);
    const updated = calls[0];
    expect(updated.stocks[0].name).toBe('tank');
    expect(updated.flows.find(f => f.id === 'f1').equation).toBe('tank * rate');
  });

  test('Escape reverts the draft without committing', () => {
    const calls = [];
    render(<FormsEditor model={baseModel()} onChange={m => calls.push(m)} />);
    const input = screen.getByLabelText('Name');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'tank' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(calls).toHaveLength(0);
    expect(screen.getByLabelText('Name').value).toBe('reservoir');
  });

  test('an empty name is rejected with an inline error', () => {
    const calls = [];
    render(<FormsEditor model={baseModel()} onChange={m => calls.push(m)} />);
    const input = screen.getByLabelText('Name');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(calls).toHaveLength(0);
    expect(screen.getByText(/Name can't be empty/)).toBeTruthy();
    expect(screen.getByLabelText('Name').value).toBe('reservoir');
  });
});

describe('FormsEditor filter box', () => {
  function multiConstantModel() {
    return {
      stocks: [], flows: [], auxiliaries: [],
      constants: [
        { id: 'c1', name: 'firm_capacity_priority', units: '', value: 0.35, min: null, max: null, description: '' },
        { id: 'c2', name: 'merit_order_discount_per_cfd_share', units: '', value: 1.85, min: null, max: null, description: '' },
      ],
      tableFunctions: [], subscriptRanges: [], sectors: [], causalLinks: [],
    };
  }

  // Each card's name renders as an <input aria-label="Name">, not a plain
  // text node, so match on input values via getAllByLabelText.
  function nameValues() {
    return screen.getAllByLabelText('Name').map(el => el.value);
  }

  test('stays mounted and clearable after narrowing results down to exactly one match', () => {
    render(<FormsEditor model={multiConstantModel()} onChange={() => {}} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Constants' }));
    const filterInput = screen.getByPlaceholderText('Filter by name…');
    fireEvent.change(filterInput, { target: { value: 'firm' } });
    expect(nameValues()).toEqual(['firm_capacity_priority']);
    // The bug: this input used to unmount here since only 1 item matched.
    const stillThere = screen.getByPlaceholderText('Filter by name…');
    fireEvent.change(stillThere, { target: { value: '' } });
    expect(nameValues().sort()).toEqual(['firm_capacity_priority', 'merit_order_discount_per_cfd_share']);
  });

  test('stays mounted and clearable after narrowing results down to zero matches', () => {
    render(<FormsEditor model={multiConstantModel()} onChange={() => {}} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Constants' }));
    const filterInput = screen.getByPlaceholderText('Filter by name…');
    fireEvent.change(filterInput, { target: { value: 'zzz-no-match' } });
    expect(screen.queryAllByLabelText('Name')).toHaveLength(0);
    const stillThere = screen.getByPlaceholderText('Filter by name…');
    fireEvent.change(stillThere, { target: { value: '' } });
    expect(nameValues().sort()).toEqual(['firm_capacity_priority', 'merit_order_discount_per_cfd_share']);
  });
});

describe('FormsEditor — formula reading', () => {
  test('an expanded card shows How this works under its equation', () => {
    const m = baseModel();
    m.flows = [{ id: 'f1', name: 'outflow', units: '', equation: 'reservoir * rate + reservoir', sourceStockId: 's1', destStockId: null, biflow: false, description: '' }];
    render(<FormsEditor model={m} onChange={() => {}} focusVariableId="f1" onClearFocusVariable={() => {}} />);
    expect(screen.getByText('How this works')).toBeTruthy();
    expect(screen.queryByText('How this formula is built')).toBeNull();
  });

  test('a one-name formula still shows How this works', () => {
    render(<FormsEditor model={baseModel()} onChange={() => {}} focusVariableId="a1" onClearFocusVariable={() => {}} />);
    expect(screen.getByText('How this works')).toBeTruthy();
  });
});

describe('FormsEditor — focusVariableId (jump from Table/Draw)', () => {
  test('switches to the variable\'s own tab and expands its card, for a non-table-function variable', () => {
    render(<FormsEditor model={baseModel()} onChange={() => {}} focusVariableId="f1" onClearFocusVariable={() => {}} />);
    expect(screen.getByRole('tab', { name: 'Flows' }).getAttribute('aria-selected')).toBe('true');
    // The equation field is only rendered for an expanded card — see
    // FormsEditor.jsx's `isExpanded && renderForm(...)`.
    expect(screen.getByDisplayValue('reservoir * rate')).toBeTruthy();
  });

  test('calls onClearFocusVariable once the jump is handled', () => {
    const onClearFocusVariable = vi.fn();
    render(<FormsEditor model={baseModel()} onChange={() => {}} focusVariableId="f1" onClearFocusVariable={onClearFocusVariable} />);
    expect(onClearFocusVariable).toHaveBeenCalledTimes(1);
  });
});

describe('FormsEditor — focusTab (jump to a FormsEditor tab with no variable id)', () => {
  test('switches straight to the given tab', () => {
    render(<FormsEditor model={baseModel()} onChange={() => {}} focusTab="sectors" onClearFocusTab={() => {}} />);
    expect(screen.getByRole('tab', { name: 'Sub-models' }).getAttribute('aria-selected')).toBe('true');
  });

  test('calls onClearFocusTab once the jump is handled', () => {
    const onClearFocusTab = vi.fn();
    render(<FormsEditor model={baseModel()} onChange={() => {}} focusTab="sectors" onClearFocusTab={onClearFocusTab} />);
    expect(onClearFocusTab).toHaveBeenCalledTimes(1);
  });

  test('with no focusTab, defaults to the stocks tab as before', () => {
    render(<FormsEditor model={baseModel()} onChange={() => {}} />);
    expect(screen.getByRole('tab', { name: 'Stocks' }).getAttribute('aria-selected')).toBe('true');
  });
});

describe('FormsEditor — new table function defaults', () => {
  test('a new table function is created with extrapolation explicitly set to "clamp"', () => {
    let latest = null;
    render(<FormsEditor model={baseModel()} onChange={m => { latest = m; }} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Table Functions' }));
    // Two "+ Add Table Function" buttons render when the list is empty (the
    // section header's and the empty-state panel's) -- either works.
    fireEvent.click(screen.getAllByText('+ Add Table Function')[0]);
    expect(latest).not.toBeNull();
    expect(latest.tableFunctions).toHaveLength(1);
    expect(latest.tableFunctions[0].extrapolation).toBe('clamp');
    expect(latest.tableFunctions[0].interpolation).toBe('linear');
  });
});

describe('FormsEditor — empty state distinguishes "no items" from "filter matched nothing"', () => {
  function twoConstantModel() {
    return {
      stocks: [], flows: [], auxiliaries: [],
      constants: [
        { id: 'c1', name: 'alpha', units: '', value: 1, min: null, max: null, description: '' },
        { id: 'c2', name: 'beta', units: '', value: 2, min: null, max: null, description: '' },
      ],
      tableFunctions: [], subscriptRanges: [], sectors: [], causalLinks: [],
    };
  }

  test('a genuinely empty tab still shows "No X yet" and the Add button', () => {
    render(<FormsEditor model={{ stocks: [], flows: [], auxiliaries: [], constants: [], tableFunctions: [], subscriptRanges: [], sectors: [], causalLinks: [] }} onChange={() => {}} />);
    expect(screen.getByText('No stocks yet')).toBeTruthy();
    expect(screen.getByText(/Add a stock to get started/)).toBeTruthy();
  });

  test('a filter matching nothing shows "No X match" instead, with no Add button and no "yet" copy', () => {
    render(<FormsEditor model={twoConstantModel()} onChange={() => {}} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Constants' }));
    fireEvent.change(screen.getByPlaceholderText('Filter by name…'), { target: { value: 'zzz-no-match' } });
    expect(screen.getByText('No constants match "zzz-no-match"')).toBeTruthy();
    expect(screen.getByText(/clear the filter above/)).toBeTruthy();
    expect(screen.queryByText('No constants yet')).toBeNull();
    expect(screen.queryByText(/get started/)).toBeNull();
    // The header's own "+ Add Constant" button is always present; the
    // empty-state panel's copy of it must NOT be -- so there's exactly one.
    expect(screen.getAllByText('+ Add Constant')).toHaveLength(1);
  });

  test('clearing the filter back to empty restores the real list (regression stays fixed alongside this change)', () => {
    render(<FormsEditor model={twoConstantModel()} onChange={() => {}} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Constants' }));
    const filterInput = screen.getByPlaceholderText('Filter by name…');
    fireEvent.change(filterInput, { target: { value: 'zzz-no-match' } });
    expect(screen.getByText(/No constants match/)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('Filter by name…'), { target: { value: '' } });
    expect(screen.queryByText(/No constants match/)).toBeNull();
    expect(screen.getAllByLabelText('Name').map(el => el.value).sort()).toEqual(['alpha', 'beta']);
  });
});

describe('FormsEditor adding', () => {
  test('a new item appears at the top of the list, newest first, without reordering the model', () => {
    let latest;
    function Spy({ initial }) {
      const [model, setModel] = useState(initial);
      latest = model;
      return <FormsEditor model={model} onChange={setModel} />;
    }
    render(<Spy initial={withSubModels()} />);
    const add = screen.getByRole('button', { name: /^\+ Add Stock$/ });
    fireEvent.click(add);
    expect(cardNames()[0]).toBe('New Stock');
    // Rename the first new stock so the two new ones can be told apart.
    const first = screen.getAllByLabelText('Name')[0];
    fireEvent.focus(first);
    fireEvent.change(first, { target: { value: 'first_added' } });
    fireEvent.blur(first);
    fireEvent.click(add);
    expect(cardNames().slice(0, 2)).toEqual([latest.stocks.at(-1).name, 'first_added']);
    expect(cardNames().slice(2)).toEqual(['reservoir', 'customers', 'cash']);
    // The model's own order is unchanged: new stocks are appended.
    expect(latest.stocks.map(s => s.name).slice(0, 4)).toEqual(['reservoir', 'customers', 'cash', 'first_added']);
  });

  test('adding clears a text filter so the new item is not hidden', () => {
    render(<Live initial={withSubModels()} />);
    const filter = screen.getByPlaceholderText('Filter by name…');
    fireEvent.change(filter, { target: { value: 'cash' } });
    expect(cardNames()).toEqual(['cash']);
    fireEvent.click(screen.getByRole('button', { name: /^\+ Add Stock$/ }));
    expect(filter.value).toBe('');
    expect(cardNames()[0]).toBe('New Stock');
  });
});
