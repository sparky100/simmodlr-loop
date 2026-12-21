import { test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, act, waitFor } from '@testing-library/react';

const capture = vi.hoisted(() => ({ author: null }));
vi.mock('@xyflow/react', async importOriginal => {
  const actual = await importOriginal();
  const { createElement } = await import('react');
  return {
    ...actual,
    ReactFlow: props => {
      if (props.nodeTypes) capture.author = props;
      return createElement(actual.ReactFlow, props);
    },
  };
});
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';
import ModelTab from '../../src/ui/visual-designer/panels/ModelTab.jsx';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
});
afterEach(() => { cleanup(); localStorage.clear(); capture.author = null; });

function fixture() {
  return {
    id: 'reciprocal-test',
    stocks: [
      { id: 's1', name: 'reservoir', initialEquation: 'rate' },
      { id: 's2', name: 'basin', initialEquation: '0' },
    ],
    flows: [], constants: [], tableFunctions: [],
    auxiliaries: [{ id: 'rate', name: 'rate', equation: '0.1' }],
    causalLinks: [{ id: 'link', fromId: 'rate', toId: 's1', polarity: '+' }],
    graph: { nodes: { s1: { x: 0, y: 0 }, s2: { x: 500, y: 0 }, rate: { x: 0, y: 220 } }, edges: [] },
    experimentDefaults: {},
  };
}

const row = name => screen.getByLabelText(`Open ${name} details`);
const explorerSearch = () => screen.getByRole('textbox', { name: 'Filter this list' });

test('an Explorer row offers Explore connections without hover, and Focus offers Show in Explorer', () => {
  const onChange = vi.fn();
  render(<VisualDesigner model={fixture()} onChange={onChange} />);
  // No mouseEnter: the action must be reachable by keyboard and touch.
  fireEvent.click(screen.getByRole('button', { name: 'Explore connections for reservoir' }));
  const region = screen.getByRole('region', { name: 'Dependency view' });
  expect(within(region).getByTitle('Dependencies and influences of reservoir')).toBeTruthy();
  fireEvent.click(within(region).getByRole('button', { name: 'Show in Explorer' }));
  expect(screen.queryByRole('region', { name: 'Dependency view' })).toBeNull();
  expect(row('reservoir').getAttribute('data-reveal-highlight')).toBe('true');
  expect(onChange).not.toHaveBeenCalled();
});

test('Show in Explorer clears a hiding search, expands the Explorer and drops focus-mode filtering', () => {
  render(<VisualDesigner model={fixture()} onChange={vi.fn()} />);
  act(() => capture.author.onNodeClick({}, { id: 's1' }));
  // Highlight neighbours narrows the Explorer to the hidden inputs of s1 (rate).
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Highlight neighbours' }));
  expect(screen.queryByLabelText('Open reservoir details')).toBeNull();
  const search = explorerSearch();
  fireEvent.change(search, { target: { value: 'zzz' } });
  fireEvent.click(screen.getByRole('button', { name: 'Collapse' }));
  expect(screen.getByRole('button', { name: 'Expand Variable Explorer' })).toBeTruthy();

  fireEvent.click(within(screen.getByTestId('design-canvas')).getByRole('button', { name: 'Explore connections', exact: true }));
  const region = screen.getByRole('region', { name: 'Dependency view' });
  fireEvent.click(within(region).getByRole('button', { name: 'Show in Explorer' }));

  expect(screen.queryByRole('region', { name: 'Dependency view' })).toBeNull();
  expect(explorerSearch().value).toBe('');
  expect(row('reservoir').getAttribute('data-reveal-highlight')).toBe('true');
  expect(screen.queryByTitle('Clear focus')).toBeNull();
  // The highlighted row can be the already-selected variable and still scrolls.
});

test('the Inspector offers Show in Explorer and expands a collapsed Explorer', () => {
  render(<VisualDesigner model={fixture()} onChange={vi.fn()} />);
  act(() => capture.author.onNodeClick({}, { id: 's1' }));
  fireEvent.click(screen.getByRole('button', { name: 'Collapse' }));
  fireEvent.click(within(screen.getByRole('tabpanel', { name: 'Variable inspector' })).getByRole('button', { name: 'Show in Explorer' }));
  expect(row('reservoir').getAttribute('data-reveal-highlight')).toBe('true');
});

test('Model panel Focus offers Show in Explorer and closes the dialog', () => {
  const onShowInExplorer = vi.fn();
  const model = { ...fixture(), causalLinks: [], graph: { nodes: { s1: { x: 0, y: 0 }, s2: { x: 500, y: 0 }, rate: { x: 0, y: 220 } } } };
  render(<ModelTab model={model} onChange={vi.fn()} validation={{ errors: [], warnings: [] }} onShowInExplorer={onShowInExplorer} />);
  fireEvent.click(screen.getByRole('button', { name: 'Expand Coverage' }));
  fireEvent.click(screen.getByText('reservoir').closest('[role="button"]'));
  const dialog = screen.getByRole('dialog', { name: 'Model panel Focus' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Show in Explorer' }));
  expect(onShowInExplorer).toHaveBeenCalledWith('s1', 'stock');
  expect(screen.queryByRole('dialog')).toBeNull();
});
