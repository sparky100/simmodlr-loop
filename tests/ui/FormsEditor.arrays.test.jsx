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

describe('FormsEditor sub-model filter (pills, as in Flow)', () => {
  const pill = name => screen.getByRole('button', { name: new RegExp(`^${name}$`) });

  test('narrows the list to one or more sub-models, or to unassigned items', () => {
    render(<Live initial={withSubModels()} />);
    expect(screen.getByRole('group', { name: 'Filter by sub-model' })).toBeTruthy();
    expect(cardNames()).toEqual(['reservoir', 'customers', 'cash']);
    expect(pill('All').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(pill('Demand'));
    expect(cardNames()).toEqual(['customers']);
    expect(screen.getByText('1 of 3 items')).toBeTruthy();
    expect(pill('All').getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(pill('Water'));
    expect(cardNames()).toEqual(['reservoir', 'customers']);
    fireEvent.click(pill('Unassigned'));
    expect(cardNames()).toEqual(['cash']);
    expect(pill('Water').getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(pill('All'));
    expect(cardNames()).toHaveLength(3);
  });

  test('is not offered on the Sub-models tab, or when the model has no sub-models', () => {
    const { unmount } = render(<Live initial={withSubModels()} />);
    fireEvent.click(screen.getByRole('tab', { name: /Sub-models/i }));
    expect(screen.queryByRole('group', { name: 'Filter by sub-model' })).toBeNull();
    unmount();
    render(<Live initial={{ ...baseModel(), stocks: [...baseModel().stocks, { id: 's2', name: 'b', initialEquation: '1' }] }} />);
    expect(screen.queryByRole('group', { name: 'Filter by sub-model' })).toBeNull();
  });

  test('a stock added while one sub-model is selected goes into it', () => {
    let latest;
    function Spy({ initial }) {
      const [model, setModel] = useState(initial);
      latest = model;
      return <FormsEditor model={model} onChange={setModel} />;
    }
    render(<Spy initial={withSubModels()} />);
    fireEvent.click(pill('Water'));
    fireEvent.click(screen.getByRole('button', { name: /^\+ Add Stock$/ }));
    expect(latest.stocks.at(-1).subModelId).toBe('sm1');
    expect(cardNames()).toEqual(['New Stock', 'reservoir']);
    // With two selected it can't tell which, so the new item is unassigned.
    fireEvent.click(pill('Demand'));
    fireEvent.click(screen.getByRole('button', { name: /^\+ Add Stock$/ }));
    expect(latest.stocks.at(-1).subModelId).toBeUndefined();
  });
});

describe('FormsEditor sub-model filter — mobile', () => {
  test('the strip does not wrap and scrolls horizontally below the breakpoint', () => {
    setMobile(true);
    render(<Live initial={withSubModels()} />);
    const group = screen.getByRole('group', { name: 'Filter by sub-model' });
    expect(group.style.flexWrap).toBe('nowrap');
    expect(group.style.overflowX).toBe('auto');
  });

  test('desktop keeps the wrapping strip', () => {
    render(<Live initial={withSubModels()} />);
    const group = screen.getByRole('group', { name: 'Filter by sub-model' });
    expect(group.style.flexWrap).toBe('wrap');
    expect(group.style.overflowX).toBe('visible');
  });

  test('the table explanation is hidden on mobile', () => {
    setMobile(true);
    render(<Live initial={withSubModels()} />);
    expect(screen.queryByText(/A stock is a quantity/)).toBeNull();
  });

  test('filtering still works on mobile', () => {
    setMobile(true);
    render(<Live initial={withSubModels()} />);
    fireEvent.click(screen.getByRole('button', { name: /^Demand$/ }));
    expect(cardNames()).toEqual(['customers']);
  });
});

describe('FormsEditor — arrayed table functions', () => {
  const model = () => ({
    ...baseModel(),
    tableFunctions: [{
      id: 'tf1', name: 'curve', inputVariableId: null, outputUnits: 'u', interpolation: 'linear', extrapolation: 'clamp',
      xyData: [{ x: 0, y: 0 }, { x: 10, y: 10 }],
      subscripts: ['r'],
      exceptTables: { East: [{ x: 0, y: 0 }, { x: 10, y: 20 }] },
      description: '',
    }],
    subscriptRanges: [{ id: 'r', name: 'Region', elements: ['East', 'West'] }],
  });

  test('chooses a curve per element and edits that curve', () => {
    const calls = [];
    render(<FormsEditor model={model()} onChange={m => calls.push(m)} focusVariableId="tf1" onClearFocusVariable={() => {}} />);
    const picker = screen.getByLabelText('Curve to edit');
    expect(picker.value).toBe('');
    fireEvent.change(picker, { target: { value: 'East' } });
    expect(screen.getByText('Use base curve')).toBeTruthy();
    expect(screen.getByDisplayValue('20')).toBeTruthy();
    const yInputs = document.querySelectorAll('input[type="number"]');
    // Last pair is the East curve's y value; changing it writes exceptTables.East.
    fireEvent.change(yInputs[yInputs.length - 1], { target: { value: '25' } });
    const latest = calls[calls.length - 1];
    expect(latest.tableFunctions[0].exceptTables.East.at(-1).y).toBe(25);
    expect(latest.tableFunctions[0].xyData.at(-1).y).toBe(10);
  });
});

describe('FormsEditor — per-element slider bounds', () => {
  const model = () => ({
    ...baseModel(),
    constants: [{ id: 'c1', name: 'rate', units: '1/year', value: { East: 1, West: 2 }, subscripts: ['r'], min: 0, max: 10, description: '' }],
    subscriptRanges: [{ id: 'r', name: 'Region', elements: ['East', 'West'] }],
  });

  test('sets a min for one element without changing the parent bound', () => {
    const calls = [];
    render(<FormsEditor model={model()} onChange={m => calls.push(m)} focusVariableId="c1" onClearFocusVariable={() => {}} />);
    fireEvent.click(screen.getByText('Use the same min/max for every element'));
    fireEvent.change(screen.getByLabelText('min for East'), { target: { value: '2' } });
    const latest = calls[calls.length - 1];
    expect(latest.constants[0].elementBounds).toEqual({ East: { min: 2 } });
    expect(latest.constants[0].min).toBe(0);
    expect(latest.constants[0].max).toBe(10);
  });
});

describe('FormsEditor — per-element descriptions', () => {
  const model = () => ({
    ...baseModel(),
    constants: [{ id: 'c1', name: 'rate', units: '1/year', value: { East: 1, West: 2 }, subscripts: ['r'], description: '', elementDescriptions: { East: 'East only.' } }],
    subscriptRanges: [{ id: 'r', name: 'Region', elements: ['East', 'West'] }],
  });

  test('sets one element\'s description without changing the parent', () => {
    const calls = [];
    render(<FormsEditor model={model()} onChange={m => calls.push(m)} focusVariableId="c1" onClearFocusVariable={() => {}} />);
    fireEvent.click(screen.getByText(/1 element with their own description/));
    const input = screen.getByLabelText('description for East');
    expect(input.value).toBe('East only.');
    fireEvent.change(input, { target: { value: 'East, described.' } });
    const latest = calls[calls.length - 1];
    expect(latest.constants[0].elementDescriptions).toEqual({ East: 'East, described.' });
  });
});

describe('independent compact filters', () => {
  const sample = { stocks: [{ id: 's', name: 'Customers', initialEquation: '1' }], flows: [], auxiliaries: [], constants: [], tableFunctions: [{ id: 'tf', name: 'Tariff curve', xyData: [{ x: 0, y: 0 }, { x: 1, y: 2 }] }], subModels: [] };
  test('one table function has a visible filter and does not inherit stock search', () => {
    render(<FormsEditor model={sample} onChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Filter Stocks'), { target: { value: 'Customers' } });
    expect(screen.queryByText('Initial Value')).toBeNull();
    fireEvent.click(screen.getByText('Table Functions'));
    expect(screen.getByLabelText('Filter Table Functions').value).toBe('');
    expect(screen.getByDisplayValue('Tariff curve')).toBeTruthy();
    expect(screen.queryByText('Curve preview')).toBeNull();
    fireEvent.change(screen.getByLabelText('Filter Table Functions'), { target: { value: 'missing' } });
    expect(screen.getByText(/No table functions match/i)).toBeTruthy();
    fireEvent.click(screen.getByText('Stocks'));
    expect(screen.getByLabelText('Filter Stocks').value).toBe('Customers');
    fireEvent.click(screen.getByLabelText('Clear filter'));
    expect(screen.getByLabelText('Filter Stocks').value).toBe('');
  });
});
