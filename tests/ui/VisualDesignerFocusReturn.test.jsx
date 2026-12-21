import { test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react';

const canvas = vi.hoisted(() => ({ authoring: null, focus: null }));
vi.mock('@xyflow/react', async importOriginal => {
  const actual = await importOriginal();
  const { createElement } = await import('react');
  return { ...actual, ReactFlow: props => {
    if (props.nodeTypes) canvas.authoring = props; else canvas.focus = props;
    return createElement(actual.ReactFlow, props);
  } };
});
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
});

test('Model panel Focus keeps authoring filters, viewport, selection and saved geometry unchanged', () => {
  const model = {
    id: 'panel-focus-return', stocks: [], flows: [], tableFunctions: [],
    constants: [{ id: 'cost', name: 'Cost', value: 2 }],
    auxiliaries: [{ id: 'total', name: 'Total', equation: 'Cost * 2', subModelId: 'billing' }],
    subModels: [{ id: 'billing', name: 'Billing' }],
    graph: { nodes: { cost: { x: 50, y: 50 }, total: { x: 400, y: 50, pinned: true } }, structureNodes: {} },
  };
  const preferences = JSON.stringify({ visibleTypes: ['stock', 'flow'], hiddenSubModelIds: [] });
  localStorage.setItem('sd.viewPrefs.panel-focus-return', preferences);
  const onChange = vi.fn();
  render(<VisualDesigner model={model} onChange={onChange} validation={{ errors: [], warnings: [] }} />);
  const viewport = { x: 150, y: -90, zoom: 0.4 };
  const instance = { getViewport: () => viewport, getZoom: () => 0.4, setViewport: vi.fn(), fitView: vi.fn() };
  act(() => canvas.authoring.onInit(instance));
  const authoringNodes = canvas.authoring.nodes;
  const savedPreferences = localStorage.getItem('sd.viewPrefs.panel-focus-return');
  fireEvent.click(screen.getByRole('button', { name: 'Expand Coverage' }));
  const trigger = screen.getByText('Total').closest('[role="button"]');
  trigger.focus();
  fireEvent.click(trigger);
  expect(screen.getByRole('dialog', { name: 'Model panel Focus' })).toBeTruthy();
  act(() => canvas.focus.onNodeClick({}, { id: 'cost', data: { kind: 'constant' } }));
  fireEvent.click(screen.getByRole('button', { name: 'Return to Coverage' }));
  expect(canvas.authoring.nodes).toEqual(authoringNodes);
  expect(instance.setViewport).not.toHaveBeenCalled();
  expect(localStorage.getItem('sd.viewPrefs.panel-focus-return')).toBe(savedPreferences);
  expect(document.activeElement).toBe(trigger);
  expect(screen.getByRole('tab', { name: 'Model' }).getAttribute('aria-selected')).toBe('true');
  expect(onChange).not.toHaveBeenCalled();
});
afterEach(() => { cleanup(); localStorage.clear(); });

test('closing Focus restores the authoring viewport, selection and keyboard trigger after exploring another variable', () => {
  const model = {
    id: 'focus-return', stocks: [], flows: [], tableFunctions: [],
    constants: [{ id: 'cost', name: 'Cost', value: 2 }],
    auxiliaries: [{ id: 'total', name: 'Total', equation: 'Cost * 2' }],
    causalLinks: [{ id: 'link', fromId: 'cost', toId: 'total', polarity: '+' }],
    graph: { nodes: { cost: { x: 50, y: 50 }, total: { x: 400, y: 50 } }, structureNodes: {} },
  };
  const onChange = vi.fn();
  localStorage.setItem('sd.viewPrefs.focus-return', JSON.stringify({ visibleTypes: ['stock', 'flow', 'auxiliary', 'constant', 'tableFunction'] }));
  render(<VisualDesigner model={model} onChange={onChange} />);
  const viewport = { x: 120, y: -40, zoom: 0.6 };
  const instance = { getViewport: () => viewport, getZoom: () => 0.6, setViewport: vi.fn(), fitView: vi.fn() };
  act(() => canvas.authoring.onInit(instance));
  act(() => canvas.authoring.onNodeClick({}, { id: 'total' }));
  act(() => canvas.authoring.onNodesChange([{ id: 'total', type: 'select', selected: true }]));
  const trigger = within(screen.getByTestId('design-canvas')).getByRole('button', { name: 'Explore connections', exact: true });
  trigger.focus();
  fireEvent.click(trigger);
  act(() => canvas.focus.onNodeClick({}, { id: 'cost', data: { kind: 'constant' } }));
  expect(screen.getByDisplayValue('Cost')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Exit dependency view' }));
  expect(screen.getByDisplayValue('Total')).toBeTruthy();
  expect(canvas.authoring.nodes.find(node => node.id === 'total').selected).toBe(true);
  expect(canvas.authoring.nodes.find(node => node.id === 'cost').selected).not.toBe(true);
  expect(instance.setViewport).toHaveBeenCalledWith(viewport);
  expect(document.activeElement).toBe(trigger);
  expect(onChange).not.toHaveBeenCalled();
});
