import { test, expect, vi, beforeAll, afterEach } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, cleanup, within, waitFor } from '@testing-library/react';
import FormsEditor from '../../src/ui/editors/FormsEditor.jsx';
import { causalLinkRows } from '../../src/ui/editors/CausalLinksTab.jsx';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
});
afterEach(cleanup);
function fixture() {
  return {
    stocks: [{ id: 'id__bank', name: 'Bank', initialEquation: '0' }], flows: [], tableFunctions: [],
    constants: [{ id: 'id__cost', name: 'Cost', value: 2 }, { id: 'id__tax', name: 'Tax', value: 1 }],
    auxiliaries: [{ id: 'id__total', name: 'Total', equation: 'Cost + Tax' }, { id: 'id__billing', name: 'Billing', equation: '0' }],
    causalLinks: [
      { id: 'id__l1', fromId: 'id__cost', toId: 'id__total', polarity: '+', description: 'Unit cost contributes to the total.' },
      { id: 'id__l2', fromId: 'id__tax', toId: 'id__total', polarity: '-' },
      { id: 'id__l3', fromId: 'id__cost', toId: 'id__billing', polarity: '+' },
      { id: 'id__l4', fromId: 'id__total', toId: 'id__bank' },
      { id: 'id__l5', fromId: 'id__gone', toId: 'id__total' },
    ],
    evidence: [{ id: 'id__ev', name: 'Cost survey', description: 'Measured costs', type: 'literature', source: 'Annual survey' }],
    assumptions: [{ id: 'id__as', name: 'Stable cost', text: 'Cost stays stable', contested: false }],
    backingLinks: [
      { id: 'id__b1', recordType: 'evidence', recordId: 'id__ev', targetType: 'causal_link', targetId: 'id__l1' },
      { id: 'id__b2', recordType: 'assumption', recordId: 'id__as', targetType: 'causal_link', targetId: 'id__l1' },
      { id: 'id__b3', recordType: 'evidence', recordId: 'id__ev', targetType: 'causal_link', targetId: 'id__l3' },
    ],
  };
}
function open(model = fixture(), props = {}) {
  const result = render(<FormsEditor model={model} onChange={vi.fn()} {...props} />);
  fireEvent.click(screen.getByRole('tab', { name: 'Causal Links' }));
  return result;
}
function rows() { return screen.getAllByRole('article'); }

test('relationship forms start collapsed with names, polarity, status and a trash icon', () => {
  const model = fixture(), onChange = vi.fn();
  const { container } = open(model, { onChange });
  expect(screen.queryByRole('table')).toBeNull();
  expect(screen.getAllByRole('button', { name: /^Expand / }).every(button => button.getAttribute('aria-expanded') === 'false')).toBe(true);
  expect(screen.queryByRole('region', { name: /^Details / })).toBeNull();
  expect(screen.queryByRole('button', { name: /^Inspect / })).toBeNull();
  expect(screen.getByRole('button', { name: 'Delete Cost to Total' }).querySelector('svg')).toBeTruthy();
  expect(rows()).toHaveLength(5);
  expect(rows()[0].textContent).toContain('PositiveSupported');
  expect(rows()[1].textContent).toContain('NegativeNeeds evidence');
  expect(rows()[2].textContent).toContain('Check relationship'); // Evidence cannot justify unsupported structure.
  expect(rows()[3].textContent).toContain('UnspecifiedNeeds evidence'); // Conceptual stock link is not a proven error.
  expect(container.textContent).not.toContain('id__');
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.queryByText('+ Add Item')).toBeNull();
});

test('From and To filters are independent, case-insensitive and partial', () => {
  open();
  fireEvent.change(screen.getByLabelText('Filter From'), { target: { value: 'cOs' } });
  expect(rows()).toHaveLength(2);
  fireEvent.change(screen.getByLabelText('Filter To'), { target: { value: 'BILL' } });
  expect(rows()).toHaveLength(1);
  fireEvent.change(screen.getByLabelText('Filter From'), { target: { value: '' } });
  expect(rows()[0].textContent).toContain('Billing');
});

test('all four filters combine and Clear filters restores the complete list', () => {
  open();
  fireEvent.change(screen.getByLabelText('Filter From'), { target: { value: 'cost' } });
  fireEvent.change(screen.getByLabelText('Filter To'), { target: { value: 'bill' } });
  fireEvent.change(screen.getByLabelText('Filter relationship'), { target: { value: 'Positive' } });
  fireEvent.change(screen.getByLabelText('Filter status'), { target: { value: 'Check relationship' } });
  expect(rows()).toHaveLength(1);
  fireEvent.change(screen.getByLabelText('Filter status'), { target: { value: 'Supported' } });
  expect(screen.getByText('No relationships match these filters.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(rows()).toHaveLength(5);
});

test('forms expand independently, collapse, and retain existing polarity editing', () => {
  const model = fixture(), onChange = vi.fn();
  open(model, { onChange });
  fireEvent.click(screen.getByRole('button', { name: 'Expand Cost to Total' }));
  fireEvent.click(screen.getByRole('button', { name: 'Expand Tax to Total' }));
  expect(screen.getAllByRole('region', { name: /^Details / })).toHaveLength(2);
  const details = screen.getByRole('region', { name: 'Details Cost to Total' });
  fireEvent.change(within(details).getAllByRole('combobox')[0], { target: { value: '-' } });
  expect(onChange.mock.calls[0][0].causalLinks[0].polarity).toBe('-');
  expect(onChange.mock.calls[0][0].auxiliaries).toBe(model.auxiliaries);
  fireEvent.click(screen.getByRole('button', { name: 'Collapse Cost to Total' }));
  expect(screen.queryByRole('region', { name: 'Details Cost to Total' })).toBeNull();
  expect(screen.getByRole('region', { name: 'Details Tax to Total' })).toBeTruthy();
  expect(onChange).toHaveBeenCalledTimes(1);
});

test('filtering preserves expansion by relationship ID and keeps the model’s existing order', () => {
  open();
  const order = rows().map(row => row.getAttribute('aria-label'));
  fireEvent.click(screen.getByRole('button', { name: 'Expand Cost to Total' }));
  fireEvent.change(screen.getByLabelText('Filter From'), { target: { value: 'Tax' } });
  expect(rows()).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Expand Tax to Total' }).getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(rows().map(row => row.getAttribute('aria-label'))).toEqual(order);
  expect(screen.getByRole('button', { name: 'Collapse Cost to Total' }).getAttribute('aria-expanded')).toBe('true');
});

test('649 relationships mount no expanded editors until requested and can be filtered to one', () => {
  const base = fixture();
  const auxiliaries = Array.from({ length: 649 }, (_, i) => ({ id: `target-${i}`, name: `Total ${i}`, equation: 'Cost + Tax' }));
  const model = { ...base, auxiliaries, causalLinks: auxiliaries.map((v, i) => ({ id: `relationship-${i}`, fromId: 'id__cost', toId: v.id, polarity: '+' })) };
  const { container } = open(model);
  // Count mounted content directly: accessible-name scans across 1,298
  // buttons measure jsdom's style queries rather than editor rendering.
  expect(container.querySelectorAll('article')).toHaveLength(649);
  expect(container.querySelectorAll('article [role="region"]')).toHaveLength(0);
  expect(container.querySelectorAll('article textarea, article select')).toHaveLength(0);
  fireEvent.change(screen.getByLabelText('Filter To'), { target: { value: 'Total 648' } });
  expect(rows()).toHaveLength(1);
  expect(screen.getByRole('status').textContent).toBe('1 of 649 relationships');
  fireEvent.click(screen.getByRole('button', { name: 'Expand Cost to Total 648' }));
  expect(screen.getAllByRole('region', { name: /^Details / })).toHaveLength(1);
  expect(screen.queryByText('Equation dependency')).toBeNull();
  // The full DOM fixture is deliberately large; browser responsiveness is
  // checked separately rather than using jsdom timing as a performance gate.
  // Under the bounded 2-worker run this single spec can take 15-25 s when
  // another heavy layout file shares the CPU, so give it an explicit bound.
}, 45000);

test('expanded entries keep editable metadata without duplicating endpoints, basis or equations', () => {
  const onChange = vi.fn();
  open(fixture(), { onChange });
  fireEvent.click(screen.getByRole('button', { name: 'Expand Cost to Total' }));
  expect(screen.getByRole('region', { name: 'Details Cost to Total' })).toBeTruthy();
  expect(screen.queryByText('Link Inspector')).toBeNull();
  expect(screen.queryByText('Equation dependency')).toBeNull();
  const details = screen.getByRole('region', { name: 'Details Cost to Total' });
  expect(within(details).queryByText('From', { exact: true })).toBeNull();
  expect(within(details).queryByText('To', { exact: true })).toBeNull();
  expect(within(details).queryByText('Basis', { exact: true })).toBeNull();
  expect(within(details).queryByText('Cost + Tax', { exact: true })).toBeNull();
  expect(screen.getByText('Unit cost contributes to the total.')).toBeTruthy();
  expect(screen.getByDisplayValue('Measured costs')).toBeTruthy();
  expect(screen.getByDisplayValue('Cost stays stable')).toBeTruthy();
  expect(onChange).not.toHaveBeenCalled();
});

test('Explore in Focus opens the relationship without navigating away, and missing endpoints cannot be explored', () => {
  const onFocusVariable = vi.fn();
  open(fixture(), { onFocusVariable });
  fireEvent.click(screen.getByRole('button', { name: 'Expand Cost to Total' }));
  const trigger = screen.getByRole('button', { name: 'Explore Cost to Total relationships' });
  fireEvent.click(trigger);
  expect(screen.getByRole('dialog', { name: 'Relationship Focus' })).toBeTruthy();
  expect(within(screen.getByRole('region', { name: 'Dependency view' })).getByTitle('Dependencies and influences of Total')).toBeTruthy();
  expect(screen.getByText('Equation dependency')).toBeTruthy();
  expect(onFocusVariable).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Close Focus' }));
  expect(document.activeElement).toBe(trigger);
  fireEvent.click(screen.getByRole('button', { name: 'Expand Missing source to Total' }));
  expect(screen.getByRole('button', { name: 'Explore Missing source to Total relationships' }).disabled).toBe(true);
});

test('formula editing in Focus preserves the originating tab, filters, expanded entries, scroll and saved edits', async () => {
  let saved;
  function Controlled() {
    const [model, setModel] = useState(fixture());
    return <FormsEditor model={model} onChange={next => { saved = next; setModel(next); }} />;
  }
  const { container } = render(<Controlled />);
  fireEvent.click(screen.getByRole('tab', { name: 'Causal Links' }));
  fireEvent.change(screen.getByLabelText('Filter To'), { target: { value: 'total' } });
  fireEvent.click(screen.getByRole('button', { name: 'Expand Cost to Total' }));
  fireEvent.click(screen.getByRole('button', { name: 'Expand Tax to Total' }));
  const scroller = container.querySelector('[style*="overflow-y: auto"]');
  scroller.scrollTop = 420;
  const trigger = screen.getByRole('button', { name: 'Explore Cost to Total relationships' });
  fireEvent.click(trigger);
  const focus = within(screen.getByRole('dialog', { name: 'Relationship Focus' }));
  fireEvent.click(focus.getByRole('button', { name: 'Open Total: Main equation in Details' }));
  await waitFor(() => expect(document.activeElement.value?.slice(document.activeElement.selectionStart, document.activeElement.selectionEnd)).toBe('Cost'));
  fireEvent.change(document.activeElement, { target: { value: 'Cost + Tax + 1' } });
  expect(saved.auxiliaries[0].equation).toBe('Cost + Tax + 1');
  fireEvent.click(focus.getByRole('button', { name: 'Back to Focus' }));
  expect(focus.getByRole('region', { name: 'Dependency view' })).toBeTruthy();
  fireEvent.click(focus.getByRole('button', { name: 'Close Focus' }));
  expect(screen.getByRole('tab', { name: 'Causal Links' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByLabelText('Filter To').value).toBe('total');
  expect(screen.getByRole('button', { name: 'Collapse Cost to Total' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Collapse Tax to Total' })).toBeTruthy();
  expect(scroller.scrollTop).toBe(420);
  expect(document.activeElement).toBe(trigger);
  expect(saved.stocks).toEqual(fixture().stocks);
  expect(saved.evidence).toEqual(fixture().evidence);
});

test('the dialog cancel action closes Focus and restores its originating entry', () => {
  open();
  fireEvent.click(screen.getByRole('button', { name: 'Expand Cost to Total' }));
  const trigger = screen.getByRole('button', { name: 'Explore Cost to Total relationships' });
  fireEvent.click(trigger);
  fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

test('deletion requires confirmation, preserves formulas and shared records, and only removes this link’s attachments', () => {
  const model = fixture(), onChange = vi.fn();
  open(model, { onChange });
  fireEvent.click(screen.getByRole('button', { name: 'Delete Cost to Total' }));
  const dialog = screen.getByRole('dialog', { name: 'Delete causal link?' });
  expect(dialog.textContent).toContain('Cost to Total');
  expect(dialog.textContent).not.toContain('id__');
  expect(dialog.textContent).toContain('may be recreated');
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Delete Cost to Total' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete', exact: true }));
  const saved = onChange.mock.calls[0][0];
  expect(saved.causalLinks.map(l => l.id)).toEqual(['id__l2', 'id__l3', 'id__l4', 'id__l5']);
  expect(saved.auxiliaries).toBe(model.auxiliaries);
  expect(saved.constants).toBe(model.constants);
  expect(saved.evidence).toBe(model.evidence);
  expect(saved.assumptions).toBe(model.assumptions);
  expect(saved.backingLinks.map(b => b.id)).toEqual(['id__b3']);
});

test('direct navigation expands a relationship and its trash icon uses the existing confirmation', () => {
  render(<FormsEditor model={fixture()} onChange={vi.fn()} focusVariableId="id__l1" />);
  expect(screen.getByRole('region', { name: 'Details Cost to Total' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Delete Cost to Total' }));
  expect(screen.getByRole('dialog')).toBeTruthy();
});

test('renamed and deleted endpoints never fall back to IDs, including linked evidence chips', () => {
  const model = fixture();
  model.constants[0].name = 'Renamed cost';
  model.constants.splice(1, 1);
  const { container } = open(model);
  expect(rows()[0].textContent).toContain('Renamed cost');
  expect(rows()[1].textContent).toContain('Missing source');
  fireEvent.click(within(rows()[1]).getByRole('button', { name: 'Expand Missing source to Total' }));
  expect(container.textContent).not.toContain('id__');
  fireEvent.click(screen.getByRole('tab', { name: 'Evidence' }));
  fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
  expect(container.textContent).not.toContain('id__');
});

test('a neutral check for conceptual/invalid formulas does not invent equation inconsistency or evidence coverage', () => {
  const model = fixture();
  model.backingLinks.push({ id: 'dangling', recordType: 'evidence', recordId: 'missing', targetType: 'causal_link', targetId: 'id__l4' });
  let row = causalLinkRows(model)[3];
  expect(row.basis.consistency).toBe('unknown');
  expect(row.status).toBe('Needs evidence');
  model.auxiliaries[1].equation = 'Cost +';
  row = causalLinkRows(model)[2];
  expect(row.basis.consistency).toBe('unknown');
  expect(row.status).toBe('Supported'); // Attached evidence is not a claim that the formula parses.
  expect(row.basis.explanation).toMatch(/cannot be parsed/);
});

test('mobile uses the same collapsed forms and exposes secondary actions only when expanded', () => {
  const original = window.matchMedia;
  window.matchMedia = query => ({ matches: query.includes('640px'), addEventListener() {}, removeEventListener() {} });
  try {
    open(fixture(), { onFocusVariable: vi.fn() });
    expect(screen.queryByRole('table', { name: 'Causal Links' })).toBeNull();
    expect(screen.getAllByRole('article')).toHaveLength(5);
    expect(screen.queryByRole('button', { name: 'Explore Cost to Total relationships' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Expand Cost to Total' }));
    expect(screen.getByRole('button', { name: 'Explore Cost to Total relationships' })).toBeTruthy();
    expect(screen.getByLabelText('Filter From')).toBeTruthy();
  } finally { window.matchMedia = original; }
});

test('a confirmed deletion survives a saved JSON round trip and opening the tab does not recreate it', () => {
  let saved;
  function Controlled() {
    const [model, setModel] = useState(fixture());
    return <FormsEditor model={model} onChange={next => { saved = JSON.parse(JSON.stringify(next)); setModel(saved); }} />;
  }
  const first = render(<Controlled />);
  fireEvent.click(screen.getByRole('tab', { name: 'Causal Links' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete Cost to Total' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete', exact: true }));
  first.unmount();
  const onChange = vi.fn();
  open(saved, { onChange });
  expect(rows()).toHaveLength(4);
  expect(screen.queryByRole('button', { name: 'Expand Cost to Total' })).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
});
