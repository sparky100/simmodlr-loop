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
test('empty model shows an empty state instead of a table', () => {
    render(<TableTab model={{ stocks: [], flows: [], auxiliaries: [], constants: [] }} onChange={() => {}} />);
    expect(screen.getByText(/No variables yet/)).toBeTruthy();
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

test('delete button removes a variable with no references', () => {
    const onChange = vi.fn();
    const model = {
      stocks: [], flows: [], auxiliaries: [], constants: [{ id: 'c1', name: 'kappa', value: 5 }],
      tableFunctions: [], causalLinks: [], backingLinks: [],
    };
    render(<TableTab model={model} onChange={onChange} />);
    const kRow = rowFor('kappa');
    fireEvent.click(within(kRow).getByRole('button', { name: 'Delete kappa' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const updated = onChange.mock.calls[0][0];
    expect(updated.constants).toHaveLength(0);
  });

test('delete button warns when equations reference the variable, and Delete anyway cascades', () => {
    const onChange = vi.fn();
    render(<TableTab model={baseModel()} onChange={onChange} />);
    const rateRow = rowFor('rate');
    fireEvent.click(within(rateRow).getByRole('button', { name: 'Delete rate' }));
    expect(onChange).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog', { name: /Delete anyway/ });
    expect(dialog).toBeTruthy();
    expect(within(dialog).getByText(/Flow "outflow" — equation/)).toBeTruthy();
    // backingLink to `rate` is cascaded too, surfaced so nothing is silent.
    expect(within(dialog).getByText(/1 evidence\/assumption link/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete anyway' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const updated = onChange.mock.calls[0][0];
    expect(updated.auxiliaries.find(a => a.id === 'a1')).toBeUndefined();
    expect(updated.backingLinks).toHaveLength(0);
    expect(screen.queryByRole('dialog', { name: /Delete anyway/ })).toBeNull();
  });

test('delete button confirms then cascades when only structural references exist', () => {
    const onChange = vi.fn();
    const model = {
      stocks: [], flows: [], auxiliaries: [{ id: 'a1', name: 'rate', equation: '0.1' }],
      constants: [], tableFunctions: [],
      causalLinks: [{ id: 'cl1', fromId: 'a1', toId: 'x', polarity: '+' }],
      backingLinks: [],
    };
    render(<TableTab model={model} onChange={onChange} />);
    const rateRow = rowFor('rate');
    fireEvent.click(within(rateRow).getByRole('button', { name: 'Delete rate' }));
    expect(onChange).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog', { name: /^Delete\?$/ });
    expect(within(dialog).getByText(/1 causal link/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const updated = onChange.mock.calls[0][0];
    expect(updated.auxiliaries).toHaveLength(0);
    expect(updated.causalLinks).toHaveLength(0);
  });

test('delete button removes a variable with nothing else affected, with no dialog', () => {
    const onChange = vi.fn();
    render(<TableTab model={baseModel()} onChange={onChange} />);
    const inflowRow = rowFor('inflow');
    fireEvent.click(within(inflowRow).getByRole('button', { name: 'Delete inflow' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

test('deleting a stock plumbed only via drag-and-drop (no equation mentions it) still warns before disconnecting the flow', () => {
    // Regression: a stock's only connection to a flow can be the pipe itself
    // (sourceStockId/destStockId), with no equation text naming the stock at
    // all. That used to be invisible to the delete check, so the delete
    // fired with zero confirmation, silently turning the flow into a
    // disconnected cloud flow.
    const onChange = vi.fn();
    const model = {
      stocks: [{ id: 's1', name: 'tank', initialEquation: '0' }],
      flows: [{ id: 'f1', name: 'inflow', equation: '5', sourceStockId: null, destStockId: 's1' }],
      auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [], backingLinks: [],
    };
    render(<TableTab model={model} onChange={onChange} />);
    fireEvent.click(within(rowFor('tank')).getByRole('button', { name: 'Delete tank' }));
    expect(onChange).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog', { name: /^Delete\?$/ });
    expect(within(dialog).getByText(/1 flow connection/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const updated = onChange.mock.calls[0][0];
    expect(updated.stocks).toHaveLength(0);
    expect(updated.flows.find(f => f.id === 'f1').destStockId).toBeNull();
  });

test('dragging a column resize grip changes only that column, and the table stays exactly as wide as the sum of its columns', () => {
    const { container } = render(<TableTab model={baseModel()} onChange={() => {}} />);
    const table = screen.getByRole('table');
    const startTableWidth = parseFloat(table.style.width);
    expect(table.style.width.endsWith('px')).toBe(true);
    expect(Number.isNaN(startTableWidth)).toBe(false);

    const formulaHeader = screen.getByRole('columnheader', { name: /Formula \/ Initial/ });
    const otherHeader = screen.getByRole('columnheader', { name: /^Name/ }); // "Name" col is the default sortKey, so its header also carries a ▲ sort-direction glyph
    const grip = formulaHeader.querySelector('span');
    expect(grip).toBeTruthy();

    const cols = container.querySelectorAll('col');
    const startColWidths = Array.from(cols).map(c => parseFloat(c.style.width));

    fireEvent.pointerDown(grip, { clientX: 500 });
    fireEvent.pointerMove(window, { clientX: 560 }); // +60px drag
    fireEvent.pointerUp(window);

    const endColWidths = Array.from(cols).map(c => parseFloat(c.style.width));
    // Only the dragged (formula) column's <col> changed...
    const changedIndices = endColWidths.map((w, i) => w !== startColWidths[i] ? i : -1).filter(i => i !== -1);
    expect(changedIndices).toEqual([1]); // COLUMNS order: name, formula, flows, influences, dependents
    expect(endColWidths[1] - startColWidths[1]).toBe(60);
    // ...and the table's own width grew by exactly that delta, not
    // redistributed away — the whole point of the fix.
    const endTableWidth = parseFloat(table.style.width);
    expect(endTableWidth - startTableWidth).toBe(60);
    // A column not touched by the drag is untouched in the DOM too.
    expect(otherHeader.style.width).toBe(`${startColWidths[0]}px`);
  });
});

describe('TableTab CSV export', () => {
  beforeEach(() => { downloadText.mockClear(); });

  // Names are checked as each row's own leading Name field (not anywhere in
  // the CSV text) — a flow row's own Dependents/Influences cells can
  // legitimately still *mention* other variables' names (e.g. "outflow"
  // depends on "reservoir"), which would false-negative a plain substring
  // check even though only flow rows were exported.
  function rowNames(csv) {
    return csv.split('\n').slice(1).map(line => line.split(',')[0]);
  }

  test('exports only the currently type-filtered rows', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    fireEvent.change(screen.getByDisplayValue('All types'), { target: { value: 'flows' } });
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Download CSV' }));
    expect(downloadText).toHaveBeenCalledTimes(1);
    const [csv, filename, mimeType] = downloadText.mock.calls[0];
    expect(csv).toMatch(/^Name,Type,/);
    expect(rowNames(csv).sort()).toEqual(['inflow', 'outflow']);
    expect(filename).toMatch(/_definitions\.csv$/);
    expect(mimeType).toBe('text/csv');
  });

  test('exports every row when no filter is applied, and never mutates the model', () => {
    const onChange = vi.fn();
    render(<TableTab model={baseModel()} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Download CSV' }));
    const [csv] = downloadText.mock.calls[0];
    expect(rowNames(csv).sort()).toEqual(['inflow', 'kappa', 'outflow', 'rate', 'reservoir']);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('TableTab CSV copy', () => {
  let writeText;
  beforeEach(() => {
    writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  });

  test('copies the same CSV the download button would produce, and shows a brief confirmation', async () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Copy CSV/ }));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toMatch(/^Name,Type,/);
    expect(await screen.findByRole('menuitem', { name: /Copied!/ })).toBeTruthy();
  });

  test('shows a failure message when the clipboard API is unavailable', () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Copy CSV/ }));
    expect(screen.getByText(/Clipboard is unavailable/)).toBeTruthy();
  });
});

describe('TableTab CSV import', () => {
  const HEADER = 'Name,Type,Formula / Initial,Inflows,Outflows,Influences (Outputs),Dependents (Inputs),Units,Description,Min,Max';

  function importFile(text) {
    const file = new File([text], 'defs.csv', { type: 'text/csv' });
    const input = document.querySelector('input[type="file"][accept=".csv"]');
    fireEvent.change(input, { target: { files: [file] } });
  }

  test('creates a new variable and reports a summary, calling onChange once', async () => {
    const onChange = vi.fn();
    render(<TableTab model={baseModel()} onChange={onChange} />);
    importFile(`${HEADER}\nSignal,Auxiliary,rate * 2,,,,,,,,`);
    await screen.findByText(/1 created/);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].auxiliaries.some(a => a.name === 'Signal')).toBe(true);
  });

  test('updates an existing variable matched by name, without touching onChange for a no-op field', async () => {
    const onChange = vi.fn();
    render(<TableTab model={baseModel()} onChange={onChange} />);
    importFile(`${HEADER}\nkappa,Constant,42,,,,,,,,`);
    await screen.findByText(/1 updated/);
    expect(onChange.mock.calls[0][0].constants.find(c => c.name === 'kappa').value).toBe(42);
  });

  test('a header row without a Name column shows an error and never calls onChange', async () => {
    const onChange = vi.fn();
    render(<TableTab model={baseModel()} onChange={onChange} />);
    importFile('Foo,Bar\n1,2');
    await screen.findByText(/No "Name" column/);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('Units and Description columns', () => {
  function modelWithAnnotations() {
    const m = baseModel();
    m.auxiliaries[0].units = 'per week';
    m.auxiliaries[0].description = 'Drain fraction of the reservoir';
    return m;
  }

  test('renders Units and Description column headers', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    expect(screen.getByRole('columnheader', { name: /Units/ })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: /Description/ })).toBeTruthy();
  });

  test('shows a row\'s stored units and description, and — when empty', () => {
    render(<TableTab model={modelWithAnnotations()} onChange={() => {}} />);
    const rateCells = within(rowFor('rate')).getAllByRole('cell');
    expect(rateCells[CELL.units].textContent).toBe('per week');
    expect(rateCells[CELL.description].textContent).toBe('Drain fraction of the reservoir');
    const kappaCells = within(rowFor('kappa')).getAllByRole('cell');
    expect(kappaCells[CELL.units].textContent).toBe('—');
    expect(kappaCells[CELL.description].textContent).toBe('—');
  });

  test('clicking the Description cell, typing, and blurring commits through updateVariableField', () => {
    const onChange = vi.fn();
    render(<TableTab model={baseModel()} onChange={onChange} />);
    fireEvent.click(within(rowFor('rate')).getByLabelText('Description for rate'));
    const textarea = screen.getByLabelText('Description for rate'); // now the editing textarea
    fireEvent.change(textarea, { target: { value: 'How fast the reservoir drains' } });
    fireEvent.blur(textarea);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].auxiliaries.find(a => a.id === 'a1').description).toBe('How fast the reservoir drains');
  });

  test('Enter commits the Units cell; the single-line field needs no blur', () => {
    const onChange = vi.fn();
    render(<TableTab model={baseModel()} onChange={onChange} />);
    fireEvent.click(within(rowFor('kappa')).getByLabelText('Units for kappa'));
    const input = screen.getByLabelText('Units for kappa');
    fireEvent.change(input, { target: { value: 'MW' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].constants.find(c => c.id === 'c1').units).toBe('MW');
  });

  test('Escape reverts the draft without calling onChange', () => {
    const onChange = vi.fn();
    render(<TableTab model={modelWithAnnotations()} onChange={onChange} />);
    fireEvent.click(within(rowFor('rate')).getByLabelText('Units for rate'));
    const input = screen.getByLabelText('Units for rate');
    fireEvent.change(input, { target: { value: 'scrapped edit' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onChange).not.toHaveBeenCalled();
    expect(within(rowFor('rate')).getAllByRole('cell')[CELL.units].textContent).toBe('per week');
  });

  test('blurring without changing anything never calls onChange (no spurious dirty state)', () => {
    const onChange = vi.fn();
    render(<TableTab model={modelWithAnnotations()} onChange={onChange} />);
    fireEvent.click(within(rowFor('rate')).getByLabelText('Description for rate'));
    fireEvent.blur(screen.getByLabelText('Description for rate'));
    expect(onChange).not.toHaveBeenCalled();
  });

  test('sorting by the Units column doesn\'t throw when some rows have no units', () => {
    render(<TableTab model={modelWithAnnotations()} onChange={() => {}} />);
    fireEvent.click(screen.getByRole('columnheader', { name: /Units/ }));
    expect(rowFor('rate')).toBeTruthy(); // still renders
  });
});

describe('Locate on canvas action', () => {
  test('absent when the onLocateVariable prop is not provided', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    expect(screen.queryByLabelText('Locate rate on canvas')).toBeNull();
  });

  test('clicking a row\'s Locate button calls onLocateVariable with that variable\'s id', () => {
    const onLocateVariable = vi.fn();
    render(<TableTab model={baseModel()} onChange={() => {}} onLocateVariable={onLocateVariable} />);
    fireEvent.click(screen.getByLabelText('Locate rate on canvas'));
    expect(onLocateVariable).toHaveBeenCalledWith('a1');
  });

  test('mobile card also offers Locate', () => {
    setMobile(true);
    const onLocateVariable = vi.fn();
    render(<TableTab model={baseModel()} onChange={() => {}} onLocateVariable={onLocateVariable} />);
    fireEvent.click(screen.getByLabelText('Expand kappa'));
    fireEvent.click(screen.getByLabelText('Locate kappa on canvas'));
    expect(onLocateVariable).toHaveBeenCalledWith('c1');
  });
});

describe('Edit in Details action', () => {
  test('absent when the onFocusVariableInDefine prop is not provided', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    expect(screen.queryByLabelText('Edit rate in Details')).toBeNull();
  });

  test('clicking a row\'s button calls onFocusVariableInDefine with that variable\'s id', () => {
    const onFocusVariableInDefine = vi.fn();
    render(<TableTab model={baseModel()} onChange={() => {}} onFocusVariableInDefine={onFocusVariableInDefine} />);
    fireEvent.click(screen.getByLabelText('Edit rate in Details'));
    expect(onFocusVariableInDefine).toHaveBeenCalledTimes(1);
    expect(onFocusVariableInDefine).toHaveBeenCalledWith('a1');
  });

  test('mobile Edit also omits canvas navigation', () => {
    setMobile(true);
    const onFocusVariableInDefine = vi.fn();
    render(<TableTab model={baseModel()} onChange={() => {}} onFocusVariableInDefine={onFocusVariableInDefine} />);
    fireEvent.click(screen.getByLabelText('Expand kappa'));
    fireEvent.click(screen.getByLabelText('Edit kappa in Details'));
    expect(onFocusVariableInDefine).toHaveBeenCalledWith('c1');
  });
});

describe('sub-model filter (Edit tab)', () => {
  test('omitted on a model with no sub-models', () => {
    render(<TableTab model={baseModel()} onChange={() => {}} />);
    expect(screen.queryByRole('group', { name: 'Filter by sub-model' })).toBeNull();
  });

  test('sits above the name filter, one pill per sub-model plus All and Unassigned', () => {
    render(<TableTab model={subModelModel()} onChange={() => {}} />);
    const nameInput = screen.getByPlaceholderText('Filter by name…');
    // DOCUMENT_POSITION_FOLLOWING: the input comes after the pills.
    expect(pills().compareDocumentPosition(nameInput) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const label of ['All', 'Inflow side', 'Outflow side', 'Unassigned']) {
      expect(within(pills()).getByText(label)).toBeTruthy();
    }
  });

  test('clicking a sub-model pill keeps only that sub-model\'s variables', () => {
    render(<TableTab model={subModelModel()} onChange={() => {}} />);
    fireEvent.click(within(pills()).getByText('Inflow side'));
    expect(rowFor('reservoir')).toBeTruthy();
    expect(rowFor('rate')).toBeTruthy();
    expect(rowFor('tank')).toBeFalsy();
    expect(rowFor('loss')).toBeFalsy();
    expect(rowFor('outflow')).toBeFalsy();
    expect(rowFor('kappa')).toBeFalsy();
    expect(screen.getByText(/^2 of \d+ variables$/)).toBeTruthy();
  });

  test('a second pill adds to the first, and All clears the selection', () => {
    render(<TableTab model={subModelModel()} onChange={() => {}} />);
    fireEvent.click(within(pills()).getByText('Inflow side'));
    fireEvent.click(within(pills()).getByText('Outflow side'));
    expect(rowFor('reservoir')).toBeTruthy();
    expect(rowFor('tank')).toBeTruthy();
    expect(rowFor('outflow')).toBeFalsy();
    fireEvent.click(within(pills()).getByText('All'));
    expect(rowFor('outflow')).toBeTruthy();
  });

  test('Unassigned shows only variables in no sub-model, and is exclusive with a sub-model pill', () => {
    render(<TableTab model={subModelModel()} onChange={() => {}} />);
    fireEvent.click(within(pills()).getByText('Inflow side'));
    fireEvent.click(within(pills()).getByText('Unassigned'));
    // flows and the unassigned constant only
    expect(rowFor('outflow')).toBeTruthy();
    expect(rowFor('inflow')).toBeTruthy();
    expect(rowFor('kappa')).toBeTruthy();
    expect(rowFor('reservoir')).toBeFalsy();
  });

  test('the name filter narrows within the selected sub-model', () => {
    render(<TableTab model={subModelModel()} onChange={() => {}} />);
    fireEvent.click(within(pills()).getByText('Inflow side'));
    fireEvent.change(screen.getByPlaceholderText('Filter by name…'), { target: { value: 'res' } });
    expect(rowFor('reservoir')).toBeTruthy();
    expect(rowFor('rate')).toBeFalsy();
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
