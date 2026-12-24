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

describe('TableTab — formula names', () => {
  // Plan A's second surface: the table shows every formula in the model, so
  // it is where "what is this name?" gets asked most. The cell stays a
  // click-to-edit target — a token is a span, not a button.
  test('a name in a formula answers a hover with its description', () => {
    const m = baseModel();
    m.constants = [{ id: 'c1', name: 'kappa', value: 5, description: 'Carrying capacity, in litres.' }];
    render(<TableTab model={m} onChange={() => {}} />);
    const cell = within(rowFor('inflow')).getAllByRole('cell')[CELL.formula];
    fireEvent.mouseEnter(within(cell).getByText('kappa'));
    const peek = screen.getByTestId('variable-peek');
    expect(peek.textContent).toContain('Carrying capacity, in litres.');
    expect(peek.textContent).toContain('= 5');
  });

  test('clicking a name still opens the formula editor', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    const cell = within(rowFor('outflow')).getAllByRole('cell')[CELL.formula];
    fireEvent.click(within(cell).getByText('reservoir'));
    expect(screen.getByDisplayValue(/reservoir \* rate/)).toBeTruthy();
  });
});

describe("TableTab", () => {
test('heading reads "Variables", not "Table"', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    expect(screen.getByText('Variables')).toBeTruthy();
    expect(screen.queryByText('Table')).toBeNull();
  });

test('groups rows into collapsible sections by type, Stocks first', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    const groupHeaders = within(tbody()).getAllByText(/item/);
    expect(groupHeaders).toHaveLength(4); // Stocks, Flows, Auxiliaries, Constants
    expect(rowFor('reservoir')).toBeTruthy();
    expect(rowFor('outflow')).toBeTruthy();
  });

test('a row carries its type only as a coloured left rail, not a per-row text badge (the group header above already labels it)', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    const cells = within(rowFor('reservoir')).getAllByRole('cell');
    expect(cells[0].textContent).not.toContain('Stock');
    expect(cells[0].textContent).toContain('reservoir');
    expect(cells[0].style.borderLeft).toMatch(/3px solid/);
    expect(cells).toHaveLength(7); // Name, Formula/Initial, Units, Description, Inflows/Outflows, Influences, Dependents
  });

test('the frozen Name cell stays a real table cell; its flex layout lives inside it', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    const nameCell = within(rowFor('reservoir')).getAllByRole('cell')[0];
    // A `<td style="display:flex">` stops behaving as a table cell in desktop
    // browsers, making the first column's height, borders and alignment drift
    // from the rest of the row. The flex wrapper belongs inside the cell.
    expect(nameCell.style.display).not.toBe('flex');
    const wrapper = nameCell.firstElementChild;
    expect(wrapper.style.display).toBe('flex');
    expect(wrapper.style.alignItems).toBe('flex-start');
  });

test('a long variable name wraps across multiple lines instead of truncating with an ellipsis', () => {
    const longName = 'Adequacy of the Ecosystem to Support Continued Growth';
    const model = { ...baseModel(), auxiliaries: [{ id: 'a2', name: longName, units: '', equation: '0.1' }] };
    render(<TableTab model={model} onChange={() => {}} />);
    const nameCell = within(rowFor(longName)).getAllByRole('cell')[0];
    expect(nameCell.textContent).toContain(longName); // full name present, not "Adequ…"
    expect(nameCell.style.whiteSpace).not.toBe('nowrap');
  });

test('a long comma-joined Influences list wraps instead of truncating', () => {
    // Equations reference other variables by NAME, not id.
    const model = {
      ...baseModel(),
      auxiliaries: [
        { id: 'a2', name: 'demand_signal', units: '', equation: 'upstream_supplier_lead_time_adjustment + downstream_retailer_backlog_pressure + seasonal_demand_multiplier_factor' },
        { id: 'a3', name: 'upstream_supplier_lead_time_adjustment', units: '', equation: '0.1' },
        { id: 'a4', name: 'downstream_retailer_backlog_pressure', units: '', equation: '0.2' },
        { id: 'a5', name: 'seasonal_demand_multiplier_factor', units: '', equation: '0.3' },
      ],
    };
    render(<TableTab model={model} onChange={() => {}} />);
    // The Dependents (Inputs) column is the last cell -- a2 depends on
    // a3/a4/a5, whose full names should all be present, comma-joined.
    const cells = within(rowFor('demand_signal')).getAllByRole('cell');
    const dependentsCell = cells[cells.length - 1];
    expect(dependentsCell.textContent).toContain('upstream_supplier_lead_time_adjustment');
    expect(dependentsCell.textContent).toContain('downstream_retailer_backlog_pressure');
    expect(dependentsCell.textContent).toContain('seasonal_demand_multiplier_factor');
    expect(dependentsCell.style.whiteSpace).not.toBe('nowrap');
  });

test('column order puts Formula/Initial directly after the frozen Name column', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    const headers = screen.getAllByRole('columnheader').map(th => th.textContent.replace(/[▲▼]/g, '').trim());
    expect(headers).toEqual(['Name', 'Formula / Initial', 'Units', 'Description', 'Inflows / Outflows', 'Influences (Outputs)', 'Dependents (Inputs)']);
  });

test('clicking the Name column header sorts rows within each group, same sort affordance as any other column', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    const flowNames = () => dataRows()
      .map(tr => within(tr).getAllByRole('cell')[0].querySelector('span span:last-child').textContent)
      .filter(n => n === 'inflow' || n === 'outflow');
    expect(flowNames()).toEqual(['inflow', 'outflow']); // default asc
    fireEvent.click(screen.getByRole('columnheader', { name: /Name/ }));
    expect(flowNames()).toEqual(['outflow', 'inflow']); // toggled to desc
  });

test('dragging a column header resize handle changes that column width', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    const nameHeader = screen.getByRole('columnheader', { name: /Name/ });
    const handle = nameHeader.querySelector('span');
    firePointer(handle, 'pointerdown', { clientX: 100 });
    firePointer(handle, 'pointermove', { clientX: 150 });
    firePointer(handle, 'pointerup', { clientX: 150 });
    const nameCol = screen.getByRole('table').querySelector('colgroup col');
    expect(parseInt(nameCol.style.width, 10)).toBe(310); // default 260 + 50px drag
    expect(parseInt(nameHeader.style.width, 10)).toBe(310);
  });

test('resize drag is clamped to the min/max column width', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    const nameHeader = screen.getByRole('columnheader', { name: /Name/ });
    const handle = nameHeader.querySelector('span');
    firePointer(handle, 'pointerdown', { clientX: 100 });
    firePointer(handle, 'pointermove', { clientX: 5000 });
    const nameCol = screen.getByRole('table').querySelector('colgroup col');
    expect(parseInt(nameCol.style.width, 10)).toBe(900);
    firePointer(handle, 'pointerup', { clientX: 5000 });
  });

test('resize grip is visible by default and brighter on hover', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    const nameHeader = screen.getByRole('columnheader', { name: /Name/ });
    const grip = nameHeader.querySelector('span span');
    expect(grip.style.background).not.toBe('transparent');
    const defaultBg = grip.style.background;
    fireEvent.pointerEnter(nameHeader.querySelector('span'));
    expect(grip.style.background).not.toBe(defaultBg);
    fireEvent.pointerLeave(nameHeader.querySelector('span'));
    expect(grip.style.background).toBe(defaultBg);
  });

test('dragging a resize handle does not also sort the column', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    const nameHeader = screen.getByRole('columnheader', { name: /Name/ });
    const handle = nameHeader.querySelector('span');
    const before = parseInt(nameHeader.style.width, 10);
    firePointer(handle, 'pointerdown', { clientX: 100 });
    firePointer(handle, 'pointermove', { clientX: 150 });
    firePointer(handle, 'pointerup', { clientX: 150 });
    expect(parseInt(nameHeader.style.width, 10)).not.toBe(before);
    // Clicking the header now would normally sort; after a drag it should not.
    fireEvent.click(nameHeader);
    const flowNames = () => dataRows()
      .map(tr => within(tr).getAllByRole('cell')[0].querySelector('span span:last-child')?.textContent)
      .filter(n => n === 'inflow' || n === 'outflow');
    expect(flowNames()).toEqual(['inflow', 'outflow']); // still default asc
  });

test('pressing Enter/Space on a focused column header sorts it, same as clicking (keyboard access)', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    const flowNames = () => dataRows()
      .map(tr => within(tr).getAllByRole('cell')[0].querySelector('span span:last-child').textContent)
      .filter(n => n === 'inflow' || n === 'outflow');
    const nameHeader = screen.getByRole('columnheader', { name: /Name/ });
    expect(nameHeader.tabIndex).toBe(0);
    fireEvent.keyDown(nameHeader, { key: 'Enter' });
    expect(flowNames()).toEqual(['outflow', 'inflow']); // toggled to desc, same as a click
    fireEvent.keyDown(nameHeader, { key: ' ' });
    expect(flowNames()).toEqual(['inflow', 'outflow']); // toggled back
  });

test('resize listeners removed on unmount are the exact same ones that were added, even after a re-render (regression)', () => {
    // A plain (non-memoized) resize handler is a new function every render;
    // the mount-time cleanup effect would only ever know about the FIRST
    // render's version, so unmounting mid-drag after any re-render (typing
    // in the filter, sorting, editing a cell — all routine) would remove a
    // listener that doesn't match what startResize actually attached,
    // leaking a live window listener and leaving the resize cursor stuck.
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const { unmount, rerender } = render(<TableTab model={baseModel()} onChange={() => {}} />);
    const nameHeader = screen.getByRole('columnheader', { name: /Name/ });
    const handle = nameHeader.querySelector('span');

    rerender(<TableTab model={baseModel()} onChange={() => {}} />); // re-render before the drag starts
    firePointer(handle, 'pointerdown', { clientX: 100 }); // starts the drag, registers window listeners
    expect(document.body.style.cursor).toBe('col-resize');

    const addedMove = addSpy.mock.calls.find(c => c[0] === 'pointermove')?.[1];
    expect(addedMove).toBeTruthy();

    unmount(); // mid-drag unmount

    const removedMove = removeSpy.mock.calls.filter(c => c[0] === 'pointermove').map(c => c[1]);
    expect(removedMove).toContain(addedMove); // the exact function that was added must be the one removed
    expect(document.body.style.cursor).toBe(''); // and the stuck cursor/no-select styles are cleared
    expect(document.body.style.userSelect).toBe('');

    addSpy.mockRestore();
    removeSpy.mockRestore();
  });

test('clicking a group header collapses and re-expands its rows', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    const amountsToggle = within(groupHeaderByType('Stock')).getByRole('button');
    expect(rowFor('reservoir')).toBeTruthy();
    fireEvent.click(amountsToggle);
    expect(rowFor('reservoir')).toBeUndefined();
    expect(amountsToggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(amountsToggle);
    expect(rowFor('reservoir')).toBeTruthy();
    expect(amountsToggle.getAttribute('aria-expanded')).toBe('true');
  });

test('a group header toggle is keyboard-focusable, unlike a bare clickable row', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    const amountsToggle = within(groupHeaderByType('Stock')).getByRole('button');
    expect(amountsToggle.tagName).toBe('BUTTON');
    expect(amountsToggle.getAttribute('aria-label')).toMatch(/Stock group/);
  });

test('Collapse all / Expand all buttons toggle every section', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    fireEvent.click(screen.getByText('Collapse all'));
    expect(dataRows()).toHaveLength(0);
    fireEvent.click(screen.getByText('Expand all'));
    expect(rowFor('reservoir')).toBeTruthy();
    expect(rowFor('outflow')).toBeTruthy();
  });

test("a Stock's Inflows/Outflows are the Flows piped into/out of it", () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    const reservoirCells = within(rowFor('reservoir')).getAllByRole('cell');
    expect(reservoirCells[CELL.flows].textContent).toBe('In: inflow · Out: outflow');
  });

test("a Stock's Dependents (Inputs) is equation-derived from its initial equation, not from its piped flows", () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    const reservoirCells = within(rowFor('reservoir')).getAllByRole('cell');
    // reservoir's initialEquation is "kappa" (a constant) — that's now its
    // Dependents, not the flows piped into/out of it (those live in the
    // separate Inflows/Outflows column, checked above).
    expect(reservoirCells[CELL.dependents].textContent).toBe('kappa');
  });

test('non-Stock rows show — in the Inflows/Outflows column, since only Stocks have pipes', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    expect(within(rowFor('outflow')).getAllByRole('cell')[CELL.flows].textContent).toBe('—');
    expect(within(rowFor('rate')).getAllByRole('cell')[CELL.flows].textContent).toBe('—');
    expect(within(rowFor('kappa')).getAllByRole('cell')[CELL.flows].textContent).toBe('—');
  });

test("a Flow/Auxiliary's Dependents still come from parsing its own equation", () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    const outflowCells = within(rowFor('outflow')).getAllByRole('cell');
    // Rendered as individual chips (not a comma-joined string) — see the
    // chip-rendering test below — so each name is checked independently.
    expect(outflowCells[CELL.dependents].textContent).toContain('rate');
    expect(outflowCells[CELL.dependents].textContent).toContain('reservoir');
  });

test('Influences/Dependents render each name as its own chip element, not one comma-joined string', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    const outflowCells = within(rowFor('outflow')).getAllByRole('cell');
    const chips = outflowCells[CELL.dependents].querySelectorAll('span');
    const chipTexts = Array.from(chips).map(el => el.textContent).filter(text => text === 'rate' || text === 'reservoir');
    expect(chipTexts.sort()).toEqual(['rate', 'reservoir']);
  });

test('Influences (Outputs) unions equation-references with flow-pipe connections', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    // outflow's equation ("reservoir * rate") reads reservoir, so reservoir's
    // Influences includes outflow.
    expect(within(rowFor('reservoir')).getAllByRole('cell')[CELL.influences].textContent).toBe('outflow');
    // outflow is piped FROM reservoir (sourceStockId), so it influences
    // reservoir directly, regardless of what its own equation names.
    expect(within(rowFor('outflow')).getAllByRole('cell')[CELL.influences].textContent).toBe('reservoir');
    // inflow is piped INTO reservoir (destStockId) — same direct pipe
    // influence, even though inflow's own equation ("kappa") never mentions
    // reservoir.
    expect(within(rowFor('inflow')).getAllByRole('cell')[CELL.influences].textContent).toBe('reservoir');
    // rate is read by outflow's equation.
    expect(within(rowFor('rate')).getAllByRole('cell')[CELL.influences].textContent).toBe('outflow');
    // kappa is read by inflow's equation AND by reservoir's initial equation
    // — under the new uniform equation-parsing, both count, so kappa now
    // influences both (previously reservoir's Inputs/Outputs were structural,
    // not equation-derived, so only inflow showed up here). Rendered as
    // individual chips (not a comma-joined string), so checked independently.
    const kappaInfluences = within(rowFor('kappa')).getAllByRole('cell')[CELL.influences];
    expect(kappaInfluences.textContent).toContain('inflow');
    expect(kappaInfluences.textContent).toContain('reservoir');
  });

test('filters by name', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    fireEvent.change(screen.getByPlaceholderText('Filter by name…'), { target: { value: 'out' } });
    expect(rowFor('outflow')).toBeTruthy();
    expect(rowFor('reservoir')).toBeUndefined();
  });

test('filters by type', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    fireEvent.change(screen.getByDisplayValue('All types'), { target: { value: 'constants' } });
    expect(rowFor('reservoir')).toBeUndefined();
    expect(rowFor('outflow')).toBeUndefined();
    expect(rowFor('kappa')).toBeTruthy();
  });
});
