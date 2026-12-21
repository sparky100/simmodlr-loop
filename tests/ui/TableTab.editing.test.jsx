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
test('a Flow/Auxiliary formula cell is staged: typing does not commit until Enter', () => {
    const onChange = vi.fn();
    render(<TableTab model={baseModel()} onChange={onChange} />);
    fireEvent.click(within(rowFor('rate')).getByText('0.1'));
    const input = screen.getByPlaceholderText('Enter equation…');
    expect(input.value).toBe('=0.1'); // "=" prefix marks Formula Mode
    fireEvent.change(input, { target: { value: '=kappa * 2' } });
    expect(onChange).not.toHaveBeenCalled(); // staged — nothing committed yet
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.queryByPlaceholderText('Enter equation…')).toBeNull(); // closed after commit
    expect(onChange).toHaveBeenCalledTimes(1);
    const updated = onChange.mock.calls[0][0];
    expect(updated.auxiliaries[0].equation).toBe('kappa * 2');
    // Same causal-link sync Define's handleUpdate triggers.
    expect(updated.causalLinks).toContainEqual(expect.objectContaining({ fromId: 'c1', toId: 'a1' }));
  });

test('Escape discards the staged edit without committing', () => {
    const onChange = vi.fn();
    render(<TableTab model={baseModel()} onChange={onChange} />);
    fireEvent.click(within(rowFor('rate')).getByText('0.1'));
    const input = screen.getByPlaceholderText('Enter equation…');
    fireEvent.change(input, { target: { value: '=kappa' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByPlaceholderText('Enter equation…')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

test('clicking away discards the staged edit without committing', () => {
    const onChange = vi.fn();
    render(<TableTab model={baseModel()} onChange={onChange} />);
    fireEvent.click(within(rowFor('rate')).getByText('0.1'));
    const input = screen.getByPlaceholderText('Enter equation…');
    fireEvent.change(input, { target: { value: '=kappa' } });
    fireEvent.mouseDown(document.body);
    expect(screen.queryByPlaceholderText('Enter equation…')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(within(rowFor('rate')).getAllByRole('cell')[1].textContent).toBe('0.1');
  });

test('Tab commits the staged edit and moves to the next editable cell', () => {
    const onChange = vi.fn();
    render(<TableTab model={baseModel()} onChange={onChange} />);
    fireEvent.click(within(rowFor('rate')).getByText('0.1'));
    const input = screen.getByPlaceholderText('Enter equation…');
    fireEvent.change(input, { target: { value: '=0.2' } });
    fireEvent.keyDown(input, { key: 'Tab' });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].auxiliaries[0].equation).toBe('0.2');
    // The next editable row after rate (auxiliary) is kappa (constant).
    expect(within(rowFor('kappa')).getByRole('textbox')).toBeTruthy();
  });

test('a constant\'s Formula/Value cell is a live-committing number input, same as Define', () => {
    const onChange = vi.fn();
    render(<TableTab model={baseModel()} onChange={onChange} />);
    const kRow = rowFor('kappa');
    fireEvent.click(within(kRow).getByText('5'));
    const input = within(kRow).getByRole('textbox');
    fireEvent.change(input, { target: { value: '9' } });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].constants[0].value).toBe(9);
  });

test('editing a constant then pressing Tab does not write a spurious equation field (regression)', () => {
    // Constants live-commit their value on every keystroke and never use the
    // staged-formula path at all — Tab used to still run the staged-commit
    // logic regardless, re-writing the PRE-EDIT staged text as a bogus
    // `equation` field onto the constant (a field constants should never
    // have), because only the Enter handler excluded constants, not Tab.
    const onChange = vi.fn();
    render(<TableTab model={baseModel()} onChange={onChange} />);
    const kRow = rowFor('kappa');
    fireEvent.click(within(kRow).getByText('5'));
    const input = within(kRow).getByRole('textbox');
    fireEvent.change(input, { target: { value: '9' } }); // live-commits value: 9
    fireEvent.keyDown(input, { key: 'Tab' }); // must only move focus, not commit anything else
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].constants[0]).toEqual({ id: 'c1', name: 'kappa', value: 9 });
  });

test('typing a decimal value for a constant is not erased mid-entry (regression)', () => {
    const onChange = vi.fn();
    render(<ControlledTableTab initialModel={baseModel()} onChangeSpy={onChange} />);
    fireEvent.click(within(rowFor('kappa')).getByText('5'));
    const input = within(rowFor('kappa')).getByRole('textbox');
    fireEvent.change(input, { target: { value: '3' } });
    fireEvent.change(input, { target: { value: '3.' } }); // the trailing "." must survive this render
    expect(input.value).toBe('3.');
    fireEvent.change(input, { target: { value: '3.5' } });
    expect(input.value).toBe('3.5');
    expect(onChange.mock.calls.at(-1)[0].constants[0].value).toBe(3.5);
  });

test('typing a negative value for a constant is not erased mid-entry (regression)', () => {
    const onChange = vi.fn();
    render(<ControlledTableTab initialModel={baseModel()} onChangeSpy={onChange} />);
    fireEvent.click(within(rowFor('kappa')).getByText('5'));
    const input = within(rowFor('kappa')).getByRole('textbox');
    fireEvent.change(input, { target: { value: '-' } }); // Number('-') is NaN — must not be discarded from the field
    expect(input.value).toBe('-');
    fireEvent.change(input, { target: { value: '-4' } });
    expect(input.value).toBe('-4');
    expect(onChange.mock.calls.at(-1)[0].constants[0].value).toBe(-4);
  });

test('an incomplete constant value (e.g. a lone "-") is never committed to the model', () => {
    const onChange = vi.fn();
    render(<ControlledTableTab initialModel={baseModel()} onChangeSpy={onChange} />);
    fireEvent.click(within(rowFor('kappa')).getByText('5'));
    const input = within(rowFor('kappa')).getByRole('textbox');
    fireEvent.change(input, { target: { value: '-' } });
    expect(onChange).not.toHaveBeenCalled(); // NaN never written
  });

test('a subscripted constant is not inline-editable', () => {
    const model = {
      ...baseModel(),
      subscriptRanges: [{ id: 'sr1', name: 'Region', elements: ['North', 'South'] }],
      constants: [{ id: 'c1', name: 'kappa', value: { North: 1, South: 2 }, subscript: 'sr1' }],
    };
    render(<TableTab model={model} onChange={() => {}} />);
    const kRow = rowFor('kappa');
    fireEvent.click(within(kRow).getByText('2 element(s)'));
    expect(within(kRow).queryByRole('textbox')).toBeNull();
    expect(within(kRow).queryByRole('textbox')).toBeNull();
    expect(within(kRow).getByText('2 element(s)')).toBeTruthy();
  });

describe('Name cell editing (desktop)', () => {
    // rowFor() locates a row by matching its Name cell's exact text, which
    // stops matching the moment that cell becomes an <input> — so every test
    // here grabs the row reference (or the span to click) BEFORE entering
    // edit mode, then uses the page-wide (unscoped) "Name" label for the
    // input itself, since only one row is ever in edit mode at a time.
    test('clicking a Name cell turns it into a text input, pre-filled with the current name', () => {
      render(<TableTab model={baseModel()} onChange={() => {}} />);
      fireEvent.click(within(rowFor('reservoir')).getByText('reservoir'));
      const input = screen.getByLabelText('Name');
      expect(input.value).toBe('reservoir');
    });

    test('Enter commits the new name via renameVariableEverywhere (propagates to referencing equations)', () => {
      const onChange = vi.fn();
      render(<TableTab model={baseModel()} onChange={onChange} />);
      fireEvent.click(within(rowFor('reservoir')).getByText('reservoir'));
      const input = screen.getByLabelText('Name');
      fireEvent.change(input, { target: { value: 'tank' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(onChange).toHaveBeenCalledTimes(1);
      const updated = onChange.mock.calls[0][0];
      expect(updated.stocks[0].name).toBe('tank');
      // outflow's equation referenced "reservoir" — renamed everywhere, not just the stock's own field.
      expect(updated.flows.find(f => f.id === 'f1').equation).toBe('tank * rate');
    });

    test('blurring the input (click away) commits, unlike the Formula cell\'s discard-on-click-away', () => {
      const onChange = vi.fn();
      render(<TableTab model={baseModel()} onChange={onChange} />);
      fireEvent.click(within(rowFor('reservoir')).getByText('reservoir'));
      const input = screen.getByLabelText('Name');
      fireEvent.change(input, { target: { value: 'tank' } });
      fireEvent.blur(input);
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange.mock.calls[0][0].stocks[0].name).toBe('tank');
    });

    test('Escape discards the draft and reverts to the committed name, without committing', () => {
      const onChange = vi.fn();
      render(<TableTab model={baseModel()} onChange={onChange} />);
      fireEvent.click(within(rowFor('reservoir')).getByText('reservoir'));
      const input = screen.getByLabelText('Name');
      fireEvent.change(input, { target: { value: 'tank' } });
      fireEvent.keyDown(input, { key: 'Escape' });
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.queryByLabelText('Name')).toBeNull(); // closed
      expect(within(rowFor('reservoir')).getByText('reservoir')).toBeTruthy(); // reverted
    });

    test('an empty name is rejected — reverts to the last committed name with an inline error, no commit', () => {
      const onChange = vi.fn();
      render(<TableTab model={baseModel()} onChange={onChange} />);
      fireEvent.click(within(rowFor('reservoir')).getByText('reservoir'));
      const input = screen.getByLabelText('Name');
      fireEvent.change(input, { target: { value: '   ' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.getByText(/Name can't be empty/)).toBeTruthy();
      expect(screen.getByLabelText('Name').value).toBe('reservoir');
    });

    test('a colliding name is rejected — reverts to the last committed name with an inline error, no commit', () => {
      const onChange = vi.fn();
      render(<TableTab model={baseModel()} onChange={onChange} />);
      fireEvent.click(within(rowFor('reservoir')).getByText('reservoir'));
      const input = screen.getByLabelText('Name');
      fireEvent.change(input, { target: { value: 'rate' } }); // collides with the existing auxiliary 'rate'
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.getByText(/already used by another variable/)).toBeTruthy();
      expect(screen.getByLabelText('Name').value).toBe('reservoir');
    });

    test('F2 on a focused (not-yet-editing) Name cell starts editing, same convention as the Formula cell', () => {
      render(<TableTab model={baseModel()} onChange={() => {}} />);
      const nameSpan = within(rowFor('reservoir')).getByText('reservoir');
      fireEvent.keyDown(nameSpan, { key: 'F2' });
      expect(screen.getByLabelText('Name')).toBeTruthy();
    });

    // The exact bug report: add a row via the + Add menu, then rename it —
    // this is what surfaced the desktop table never having name-editing at
    // all, so it's worth its own explicit end-to-end case.
    test('a freshly-added row\'s name is editable, same as any existing row', () => {
      const onChange = vi.fn();
      const { rerender } = render(<TableTab model={baseModel()} onChange={onChange} />);
      fireEvent.click(screen.getByLabelText('Add variable'));
      fireEvent.click(screen.getByRole('button', { name: 'Constant' })); // disambiguate from the type-filter <option> of the same text
      const created = onChange.mock.calls[0][0];
      const newConstant = created.constants[created.constants.length - 1];
      rerender(<TableTab model={created} onChange={onChange} />);
      fireEvent.click(within(rowFor(newConstant.name)).getByText(newConstant.name));
      const input = screen.getByLabelText('Name');
      fireEvent.change(input, { target: { value: 'Death Rate' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      const final = onChange.mock.calls[1][0];
      expect(final.constants.find(c => c.id === newConstant.id).name).toBe('Death Rate');
    });
  });
});
