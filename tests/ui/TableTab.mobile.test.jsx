import { useState } from 'react';
import { makeModel, makeStock, makeFlow, makeAuxiliary, makeConstant } from '../helpers/builders.js';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import TableTab from '../../src/ui/editors/TableTab.jsx';
import { downloadText } from '../../src/ui/shared/downloadText.js';

// Intercepting at this module boundary (rather than jsdom's Blob/anchor
// mechanics) is only possible because downloadText is its own shared
// module — see downloadText.js's own comment for why it was extracted.
vi.mock('../../src/ui/shared/downloadText.js', () => ({ downloadText: vi.fn() }));

afterEach(cleanup);

const originalMatchMedia = window.matchMedia;
function setMobile(isMobile) {
  window.matchMedia = query => ({
    matches: isMobile && query.includes('640px'),
    media: query,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  });
}
beforeEach(() => { window.matchMedia = originalMatchMedia; });

function baseModel() {
  return makeModel({
    stocks: [makeStock({ id: 's1', name: 'reservoir', initialEquation: 'kappa' })],
    flows: [
      makeFlow({ id: 'f1', name: 'outflow', equation: 'reservoir * rate', sourceStockId: 's1' }),
      makeFlow({ id: 'f2', name: 'inflow', equation: 'kappa', destStockId: 's1' }),
    ],
    auxiliaries: [makeAuxiliary({ id: 'a1', name: 'rate', equation: '0.1' })],
    constants: [makeConstant({ id: 'c1', name: 'kappa', value: 5 })],
    backingLinks: [{ id: 'bl1', recordType: 'evidence', recordId: 'ev1', targetType: 'variable', targetId: 'a1' }],
  });
}

// TableTab is a controlled component -- a test that renders it once with a
// static model prop and a bare vi.fn() onChange (as every other test in
// this file does) can't reproduce the actual bug this regression test is
// for: the real app re-renders TableTab with the UPDATED model after every
// onChange, and it's specifically THAT re-render — feeding the new,
// round-tripped model value back into the input's `value` prop — that
// used to erase an in-progress "-"/decimal-point keystroke. This wrapper
// closes that loop so the test exercises the same feedback cycle the real
// app does.
function ControlledTableTab({ initialModel, onChangeSpy }) {
  const [model, setModel] = useState(initialModel);
  return <TableTab model={model} onChange={m => { onChangeSpy(m); setModel(m); }} />;
}

function tbody() {
  return screen.getByRole('table').querySelector('tbody');
}

// A group header row has a single colSpan cell; a data row has one <td>
// per column. Every variable name can legitimately appear more than once
// (its own Name cell, plus anywhere it's listed as another row's Input or
// Output), so rows are located by the Name column's exact value rather
// than by a page-wide text search.
function dataRows() {
  return within(tbody()).getAllByRole('row').filter(tr => tr.querySelectorAll('td').length > 1);
}
function rowFor(name) {
  return dataRows().find(tr => {
    const nameCell = within(tr).getAllByRole('cell')[0];
    // The name cell is [type-badge][name][delete-button]; the name text is
    // the last span inside the variable's label wrapper.
    return nameCell.querySelector('span span:last-child')?.textContent === name;
  });
}
// Column positions in a data row, mirroring TableTab's COLUMNS order — one
// named map instead of magic indices sprinkled through the assertions, so
// the next column addition shifts exactly one place.
const CELL = { name: 0, formula: 1, units: 2, description: 3, flows: 4, influences: 5, dependents: 6 };
function groupHeaderByType(typeLabel) {
  const matches = within(tbody()).getAllByText(typeLabel);
  return matches.map(el => el.closest('tr')).find(tr => tr.querySelectorAll('td').length === 1);
}

// jsdom has no PointerEvent constructor, so fireEvent's pointer helpers can't
// carry clientX. Dispatch a native MouseEvent with the pointer event's type
// instead — React's synthetic system keys on the event type string, so the
// component's pointer handlers still fire with a reliable clientX.
function firePointer(el, type, init) {
  fireEvent(el, new window.MouseEvent(type, { bubbles: true, cancelable: true, composed: true, ...init }));
}

describe("TableTab", () => {
describe('mobile card view', () => {
    beforeEach(() => setMobile(true));

    test('renders cards instead of a table', () => {
      render(<TableTab model={baseModel()} onChange={() => {}} />);
      expect(screen.queryByRole('table')).toBeNull();
      // Each collapsed card is a button with an explicit aria-label.
      expect(screen.getByRole('button', { name: 'Expand reservoir' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Expand outflow' })).toBeTruthy();
    });

    test('tapping a card expands it and reveals editable fields', () => {
      render(<TableTab model={baseModel()} onChange={() => {}} />);
      fireEvent.click(screen.getByRole('button', { name: 'Expand rate' }));
      expect(screen.getByLabelText(/Name/)).toBeTruthy();
      expect(screen.getByLabelText(/Formula \/ Initial/)).toBeTruthy();
      expect(screen.getByLabelText(/Units/)).toBeTruthy();
      expect(screen.getByLabelText(/Description/)).toBeTruthy();
    });

    test('editing a name in a card commits through onChange', () => {
      const onChange = vi.fn();
      render(<TableTab model={baseModel()} onChange={onChange} />);
      fireEvent.click(screen.getByRole('button', { name: 'Expand rate' }));
      const nameInput = screen.getByLabelText(/Name/);
      fireEvent.change(nameInput, { target: { value: 'growth_rate' } });
      fireEvent.blur(nameInput);
      expect(onChange).toHaveBeenCalledTimes(1);
      const updated = onChange.mock.calls[0][0];
      expect(updated.auxiliaries[0].name).toBe('growth_rate');
    });

    test('name editing allows clearing and retyping the first character without reverting', () => {
      const onChange = vi.fn();
      render(<TableTab model={baseModel()} onChange={onChange} />);
      fireEvent.click(screen.getByRole('button', { name: 'Expand rate' }));
      const nameInput = screen.getByLabelText(/Name/);
      fireEvent.focus(nameInput);
      fireEvent.change(nameInput, { target: { value: '' } });
      expect(nameInput.value).toBe('');
      fireEvent.change(nameInput, { target: { value: 'g' } });
      expect(nameInput.value).toBe('g');
      fireEvent.change(nameInput, { target: { value: 'growth_rate' } });
      fireEvent.blur(nameInput);
      expect(onChange).toHaveBeenCalledTimes(1);
      const updated = onChange.mock.calls[0][0];
      expect(updated.auxiliaries[0].name).toBe('growth_rate');
    });

    test('blurring an emptied name field reverts it and shows a validation message instead of silently discarding it', () => {
      // renameVariableEverywhere silently no-ops on an empty name, so
      // clearing the field and blurring away (tabbing to another field,
      // clicking elsewhere) used to just revert with zero feedback that the
      // edit was rejected.
      const onChange = vi.fn();
      render(<TableTab model={baseModel()} onChange={onChange} />);
      fireEvent.click(screen.getByRole('button', { name: 'Expand rate' }));
      const nameInput = screen.getByLabelText(/Name/);
      fireEvent.focus(nameInput);
      fireEvent.change(nameInput, { target: { value: '' } });
      fireEvent.blur(nameInput);
      expect(onChange).not.toHaveBeenCalled();
      expect(nameInput.value).toBe('rate'); // reverted
      expect(screen.getByText(/Name can't be empty/)).toBeTruthy();
    });

    test('committing a name that collides with another existing variable reverts it and shows an inline error', () => {
      const onChange = vi.fn();
      render(<TableTab model={baseModel()} onChange={onChange} />);
      fireEvent.click(screen.getByRole('button', { name: 'Expand rate' }));
      const nameInput = screen.getByLabelText(/Name/);
      fireEvent.focus(nameInput);
      fireEvent.change(nameInput, { target: { value: 'kappa' } }); // collides with the existing constant 'kappa'
      fireEvent.blur(nameInput);
      expect(onChange).not.toHaveBeenCalled();
      expect(nameInput.value).toBe('rate'); // reverted
      expect(screen.getByText(/already used by another variable/)).toBeTruthy();
    });

    test('group headers collapse and expand the card list', () => {
      render(<TableTab model={baseModel()} onChange={() => {}} />);
      const amountHeader = screen.getByRole('button', { name: /Stock group/ });
      expect(screen.getByRole('button', { name: 'Expand reservoir' })).toBeTruthy();
      fireEvent.click(amountHeader);
      expect(screen.queryByRole('button', { name: 'Expand reservoir' })).toBeNull();
      fireEvent.click(amountHeader);
      expect(screen.getByRole('button', { name: 'Expand reservoir' })).toBeTruthy();
    });

    test('Add menu creates a new variable of the chosen kind', () => {
      const onChange = vi.fn();
      render(<TableTab model={baseModel()} onChange={onChange} />);
      fireEvent.click(screen.getByRole('button', { name: 'Add variable' }));
      fireEvent.click(screen.getByRole('button', { name: 'Stock' }));
      expect(onChange).toHaveBeenCalledTimes(1);
      const updated = onChange.mock.calls[0][0];
      expect(updated.stocks.length).toBe(2);
      expect(updated.stocks[1].name).toMatch(/^Stock \d+$/);
      expect(updated.graph?.nodes?.[updated.stocks[1].id]).toBeTruthy();
    });

    test('Add menu item survives mousedown outside-button but inside dropdown', () => {
      const onChange = vi.fn();
      render(<TableTab model={baseModel()} onChange={onChange} />);
      fireEvent.click(screen.getByRole('button', { name: 'Add variable' }));
      const amountBtn = screen.getByRole('button', { name: 'Stock' });
      // Simulate the real touch/mouse sequence: mousedown on the item, then click.
      // The dropdown must stay mounted through the mousedown so the click fires.
      fireEvent.mouseDown(amountBtn);
      expect(screen.getByRole('button', { name: 'Stock' })).toBeTruthy();
      fireEvent.click(amountBtn);
      expect(onChange).toHaveBeenCalledTimes(1);
    });
  });
});

describe('sub-model filter (Edit tab) — mobile', () => {
  test('the strip does not wrap and scrolls horizontally below the breakpoint', () => {
    setMobile(true);
    render(<TableTab model={subModelModel()} onChange={() => {}} />);
    const group = pills();
    expect(group.style.flexWrap).toBe('nowrap');
    expect(group.style.overflowX).toBe('auto');
  });

  test('desktop also keeps the strip on one scrolling row', () => {
    render(<TableTab model={subModelModel()} onChange={() => {}} />);
    const group = pills();
    expect(group.style.flexWrap).toBe('nowrap');
    expect(group.style.overflowX).toBe('auto');
  });

  test('the long help paragraph is hidden on mobile and shown on desktop', () => {
    setMobile(true);
    const { unmount } = render(<TableTab model={subModelModel()} onChange={() => {}} />);
    expect(screen.queryByText(/grouped by type/)).toBeNull();
    unmount();
    setMobile(false);
    render(<TableTab model={subModelModel()} onChange={() => {}} />);
    expect(screen.getByText(/grouped by type/)).toBeTruthy();
  });

  test('a selected pill stays present (and pressed) on mobile, and filters the mobile cards', () => {
    setMobile(true);
    render(<TableTab model={subModelModel()} onChange={() => {}} />);
    fireEvent.click(within(pills()).getByText('Inflow side'));
    expect(within(pills()).getByText('Inflow side').getAttribute('aria-pressed')).toBe('true');
    // Mobile renders cards, not a table — assert on the card's name text.
    expect(screen.getByText('reservoir')).toBeTruthy();
    expect(screen.queryByText('tank')).toBeNull();
  });
});

function subModelModel() {
  return {
    ...baseModel(),
    stocks: [
      { id: 's1', name: 'reservoir', initialEquation: 'kappa', subModelId: 'smA' },
      { id: 's2', name: 'tank', initialEquation: '0', subModelId: 'smB' },
    ],
    auxiliaries: [{ id: 'a1', name: 'rate', equation: '0.1', subModelId: 'smA' }],
    constants: [
      { id: 'c1', name: 'kappa', value: 5, subModelId: null },
      { id: 'c2', name: 'loss', value: 1, subModelId: 'smB' },
    ],
    subModels: [
      { id: 'smA', name: 'Inflow side', color: '#3498DB' },
      { id: 'smB', name: 'Outflow side', color: '#F59E0B' },
    ],
  };
}

function pills() {
  return screen.getByRole('group', { name: 'Filter by sub-model' });
}
