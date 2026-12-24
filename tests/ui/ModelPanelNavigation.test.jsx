import { test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, waitFor } from '@testing-library/react';
import ModelTab from '../../src/ui/visual-designer/panels/ModelTab.jsx';
import { warningTarget } from '../../src/ui/visual-designer/panels/warningTarget.js';
import { buildCoverageItems } from '../../src/ui/visual-designer/panels/EvidenceCoveragePanel.jsx';
import { buildFocusedSubModelGraph } from '../../src/ui/visual-designer/focusedDependencyGraph.js';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
});
afterEach(cleanup);

function fixture() {
  return {
    id: 'panel-navigation', name: 'Panel navigation', stocks: [], flows: [], tableFunctions: [],
    constants: [{ id: 'cost', name: 'Cost', value: 2 }],
    auxiliaries: [{ id: 'total', name: 'Total', equation: 'Cost', subModelId: 'billing' },
      { id: 'other', name: 'Other', equation: 'Total + 1', subModelId: 'elsewhere' }],
    subModels: [{ id: 'billing', name: 'Billing' }, { id: 'elsewhere', name: 'Elsewhere' }, { id: 'empty', name: 'Empty' }],
    causalLinks: [{ id: 'link', fromId: 'cost', toId: 'total', polarity: '+' }],
    graph: { nodes: { total: { x: 412, y: 83, pinned: true } }, structureNodes: {} },
  };
}

test('warning targets use exact, unique owners and relationships, never incidental names', () => {
  const model = fixture();
  expect(warningTarget(model, "Auxiliary 'Total': no units defined.")).toEqual({ id: 'total', kind: 'auxiliary' });
  expect(warningTarget(model, "Causal link 'Cost' → 'Total': the arrow is stale.")).toEqual({ id: 'link', kind: 'causalLink' });
  expect(warningTarget(model, "Causal link 'link' (cost → total): participates in 2 feedback loops.")).toEqual({ id: 'link', kind: 'causalLink' });
  expect(warningTarget(model, "Sub-model 'Billing': headline variable no longer exists.")).toEqual({ id: 'billing', kind: 'subModel' });
  expect(warningTarget(model, "DT too large; consider 'Total'.")).toBeNull();
  expect(warningTarget({ ...model, auxiliaries: [...model.auxiliaries, { id: 'duplicate', name: 'Total' }] }, "Auxiliary 'Total': no units defined.")).toBeNull();
  expect(warningTarget(model, "Auxiliary 'Deleted': no units defined.")).toBeNull();
});

test('Coverage retains exact filters, scroll, expanded section and keyboard trigger after exploration', () => {
  const model = fixture();
  const before = JSON.stringify(model);
  const onChange = vi.fn();
  const { container } = render(<div data-testid="scroll" style={{ overflowY: 'auto', height: 300 }}><ModelTab model={model} onChange={onChange} validation={{ errors: [], warnings: [] }} /></div>);
  fireEvent.click(screen.getByRole('button', { name: 'Expand Coverage' }));
  const [types, statuses] = screen.getAllByRole('combobox');
  expect(within(types).queryByRole('option', { name: 'Feedback loops' })).toBeNull();
  fireEvent.change(types, { target: { value: 'variable' } });
  fireEvent.change(statuses, { target: { value: 'unbacked' } });
  const trigger = screen.getByText('Total').closest('[role="button"]');
  const scroll = screen.getByTestId('scroll');
  scroll.scrollTop = 173;
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'Enter' });
  const dialog = screen.getByRole('dialog', { name: 'Model panel Focus' });
  expect(within(dialog).getByDisplayValue('Total')).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Return to Coverage' }));
  expect(types.value).toBe('variable');
  expect(statuses.value).toBe('unbacked');
  expect(scroll.scrollTop).toBe(173);
  expect(document.activeElement).toBe(trigger);
  expect(container.querySelector('dialog')).toBeNull();
  expect(screen.getByRole('button', { name: 'Collapse Coverage' })).toBeTruthy();
  expect(JSON.stringify(model)).toBe(before);
  expect(onChange).not.toHaveBeenCalled();
});

test('Health warnings navigate when resolvable, preserve the warning group and support Escape return', () => {
  render(<ModelTab model={fixture()} onChange={vi.fn()} validation={{ errors: [], warnings: ["Auxiliary 'Total': no units defined.", 'DT=2 may be too large.'] }} />);
  const summary = screen.getByText('Units: 1 warning');
  const group = summary.closest('details');
  group.open = true;
  const trigger = screen.getByRole('button', { name: "Auxiliary 'Total': no units defined." });
  trigger.focus();
  fireEvent.click(trigger);
  const authoringShortcut = vi.fn();
  document.addEventListener('keydown', authoringShortcut);
  fireEvent.keyDown(screen.getByRole('button', { name: 'Return to Health' }), { key: 'Escape' });
  document.removeEventListener('keydown', authoringShortcut);
  expect(authoringShortcut).not.toHaveBeenCalled();
  fireEvent(screen.getByRole('dialog'), new Event('cancel', { bubbles: false, cancelable: true }));
  expect(group.open).toBe(true);
  expect(document.activeElement).toBe(trigger);
  expect(screen.queryByRole('button', { name: 'DT=2 may be too large.' })).toBeNull();
});

test('a Coverage relationship opens its exact formula inside Focus and returns to its filtered list', async () => {
  const onChange = vi.fn();
  render(<ModelTab model={fixture()} onChange={onChange} validation={{ errors: [], warnings: [] }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Expand Coverage' }));
  const types = screen.getAllByRole('combobox')[0];
  fireEvent.change(types, { target: { value: 'causal_link' } });
  const trigger = screen.getByText('Cost → Total').closest('[role="button"]');
  trigger.focus();
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('button', { name: 'Open Total: Main equation in Details' }));
  await waitFor(() => {
    const editor = document.activeElement;
    expect(editor.tagName).toBe('TEXTAREA');
    expect(editor.value.slice(editor.selectionStart, editor.selectionEnd)).toBe('Cost');
  });
  fireEvent.click(screen.getByRole('button', { name: 'Back to Focus' }));
  fireEvent.click(screen.getByRole('button', { name: 'Return to Coverage' }));
  expect(types.value).toBe('causal_link');
  expect(document.activeElement).toBe(trigger);
  expect(onChange).not.toHaveBeenCalled();
});

test('Readability returns to its original section after inspecting the affected variable', () => {
  render(<ModelTab model={fixture()} onChange={vi.fn()} validation={{ errors: [], warnings: [] }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Expand Readability' }));
  const trigger = screen.getByRole('button', { name: 'Total', exact: true });
  trigger.focus();
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('button', { name: 'Return to Readability' }));
  expect(document.activeElement).toBe(trigger);
  expect(screen.getByRole('button', { name: 'Collapse Readability' })).toBeTruthy();
});

test('Health overlap warnings navigate unique current names and leave missing names explanatory', () => {
  render(<ModelTab model={fixture()} onChange={vi.fn()} validation={{ errors: [], warnings: [] }}
    fixedConflicts={[["Total", "Deleted"]]} subModelConflicts={[["Billing", "Gone"]]} />);
  fireEvent.click(screen.getByRole('button', { name: 'Billing', exact: true }));
  expect(within(screen.getByRole('dialog')).getByText('Sub-model · Billing')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Return to Health' }));
  expect(screen.queryByRole('button', { name: 'Deleted', exact: true })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Gone', exact: true })).toBeNull();
});

test('a pinned overlap opens the variable on the canvas, not the dependency view', () => {
  const onReveal = vi.fn();
  render(<ModelTab model={fixture()} onChange={vi.fn()} onReveal={onReveal} validation={{ errors: [], warnings: [] }}
    fixedConflicts={[["Total", "Deleted"]]} />);
  fireEvent.click(screen.getByRole('button', { name: 'Total', exact: true }));
  expect(onReveal).toHaveBeenCalledWith('total', expect.any(String));
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('a sub-model overlap opens the sub-model on the canvas', () => {
  const onReveal = vi.fn();
  render(<ModelTab model={fixture()} onChange={vi.fn()} onReveal={onReveal} validation={{ errors: [], warnings: [] }}
    subModelConflicts={[["Billing", "Gone"]]} />);
  fireEvent.click(screen.getByRole('button', { name: 'Billing', exact: true }));
  expect(onReveal).toHaveBeenCalledWith('billing', 'subModel');
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('Focus offers Locate on canvas, which closes Focus and reveals the variable', () => {
  const onReveal = vi.fn();
  render(<ModelTab model={fixture()} onChange={vi.fn()} onReveal={onReveal} validation={{ errors: [], warnings: [] }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Expand Sub-models' }));
  fireEvent.click(screen.getByRole('button', { name: 'Explore Billing sub-model' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Locate on canvas' }));
  expect(onReveal).toHaveBeenCalledWith('billing', 'subModel');
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('Sub-model summary is concise and Focus opens the requested members and boundary, including an empty group', () => {
  const model = fixture();
  const graph = buildFocusedSubModelGraph(model, 'billing');
  expect(graph.label).toBe('Sub-model · Billing');
  expect(graph.nodes.map(node => node.id).sort()).toEqual(['cost', 'other', 'total']);
  expect(graph.nodes.filter(node => node.outsideSubModel).map(node => node.id).sort()).toEqual(['cost', 'other']);
  expect(graph.edges.map(edge => [edge.source, edge.target])).toEqual(expect.arrayContaining([['cost', 'total'], ['total', 'other']]));
  render(<ModelTab model={model} onChange={vi.fn()} validation={{ errors: [], warnings: [] }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Expand Sub-models' }));
  expect(screen.queryByText('Takes in from outside')).toBeNull();
  expect(screen.queryByText('Feeds to the outside')).toBeNull();
  for (const name of ['Billing', 'Empty']) {
    const trigger = screen.getByRole('button', { name: `Explore ${name} sub-model` });
    trigger.focus();
    fireEvent.click(trigger);
    expect(within(screen.getByRole('dialog')).getByText(`Sub-model · ${name}`)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Return to Sub-models' }));
    expect(document.activeElement).toBe(trigger);
  }
});

test('Model panel excludes feedback-loop grading without removing shared coverage or loop analysis', () => {
  const model = { ...fixture(), stocks: [{ id: 'bank', name: 'Bank', initialEquation: '0' }],
    flows: [{ id: 'growth', name: 'Growth', equation: 'Bank', destStockId: 'bank' }] };
  expect(buildCoverageItems(model).some(item => item.targetType === 'feedback_loop')).toBe(true);
  render(<ModelTab model={model} onChange={vi.fn()} validation={{ errors: [], warnings: [] }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Expand Coverage' }));
  expect(screen.queryByRole('option', { name: 'Feedback loops' })).toBeNull();
  expect(screen.queryByText(/R1 \(reinforcing\)/)).toBeNull();
});

test('Health warnings about a named assumption open it in Details', () => {
  const onSwitchToForms = vi.fn();
  const model = { ...fixture(), assumptions: [{ id: 'as_facility', name: 'Working-capital facility terms', text: '', contested: true }] };
  const message = "Assumption 'Working-capital facility terms' is contested and affects 7741 different feedback loops — disagreement here has outsized downstream effect.";
  expect(warningTarget(model, message)).toEqual({ id: 'as_facility', kind: 'assumption' });
  render(<ModelTab model={model} onChange={vi.fn()} onSwitchToForms={onSwitchToForms} validation={{ errors: [], warnings: [message] }} />);
  screen.getByText('Evidence & assumptions: 1 warning').closest('details').open = true;
  fireEvent.click(screen.getByRole('button', { name: message }));
  expect(onSwitchToForms).toHaveBeenCalledWith('as_facility');
});
