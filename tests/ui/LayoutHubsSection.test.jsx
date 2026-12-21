import { test, expect, beforeAll, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
});
afterEach(() => { cleanup(); localStorage.clear(); });

function hubModel() {
  return {
    id: 'layout-hubs-test',
    stocks: [
      { id: 's1', name: 'Reservoir', initialEquation: '1', subModelId: 'water' },
      { id: 's2', name: 'Basin', initialEquation: '1', subModelId: 'water' },
      { id: 's3', name: 'River', initialEquation: '1', subModelId: 'river' },
    ],
    flows: [],
    auxiliaries: [
      { id: 'hub', name: 'Hub', equation: '1', subModelId: 'water' },
      { id: 'r1', name: 'Reader One', equation: 'Hub + Reservoir', subModelId: 'river' },
      { id: 'r2', name: 'Reader Two', equation: 'Hub * 2', subModelId: 'river' },
    ],
    constants: [], tableFunctions: [], causalLinks: [],
    subModels: [{ id: 'water', name: 'Water' }, { id: 'river', name: 'River' }],
    graph: { nodes: { s1: { x: 0, y: 0 }, s2: { x: 300, y: 0 }, s3: { x: 600, y: 0 }, hub: { x: 0, y: 250 }, r1: { x: 300, y: 250 }, r2: { x: 600, y: 250 } }, edges: [] },
    experimentDefaults: {},
  };
}

function openHubs() {
  fireEvent.click(screen.getByRole('button', { name: 'Expand Layout hubs' }));
  return screen.getByRole('button', { name: 'Collapse Layout hubs' }).parentElement;
}

test('Layout hubs is collapsed, hidden when there are no connections, and does nothing automatically', () => {
  const noEdges = { ...hubModel(), auxiliaries: [{ id: 'r1', name: 'No edges', equation: '1' }] };
  const first = render(<VisualDesigner model={noEdges} onChange={vi.fn()} />);
  expect(screen.queryByText('Layout hubs')).toBeNull();
  first.unmount();

  const onChange = vi.fn();
  render(<VisualDesigner model={hubModel()} onChange={onChange} />);
  expect(screen.getByRole('button', { name: 'Expand Layout hubs' })).toBeTruthy();
  expect(screen.queryByTestId('layout-hub-hub')).toBeNull();
  openHubs();
  expect(screen.getByTestId('layout-hub-hub')).toBeTruthy();
  // Opening the section creates no ghost, hides nothing and writes nothing.
  expect(onChange).not.toHaveBeenCalled();
});

test('hub actions are manual: Explore opens Focus, Add ghost creates a ghost, Hide toggles visibility', () => {
  const onChange = vi.fn();
  render(<VisualDesigner model={hubModel()} onChange={onChange} />);
  openHubs();
  const hubRow = screen.getByTestId('layout-hub-hub');
  expect(within(hubRow).getByText(/2 connections/)).toBeTruthy();
  expect(within(hubRow).getByText(/2 across sub-models/)).toBeTruthy();
  expect(within(hubRow).queryByText(/score/i)).toBeNull();
  expect(within(hubRow).getByRole('button', { name: 'Add ghost for Hub' })).toBeTruthy();

  // A stock can be a hub but is never offered a ghost.
  const stockRow = screen.getByTestId('layout-hub-s1');
  expect(within(stockRow).queryByRole('button', { name: /Add ghost/ })).toBeNull();

  fireEvent.click(within(hubRow).getByRole('button', { name: 'Explore connections for Hub' }));
  expect(screen.getByRole('dialog', { name: 'Model panel Focus' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Return to Layout hubs' }));

  fireEvent.click(within(hubRow).getByRole('button', { name: 'Add ghost for Hub' }));
  const ghostModel = onChange.mock.calls.at(-1)[0];
  expect(ghostModel.graph.ghosts).toHaveLength(1);
  expect(ghostModel.graph.ghosts[0].variableId).toBe('hub');

  const callsBeforeHide = onChange.mock.calls.length;
  fireEvent.click(within(screen.getByTestId('layout-hub-hub')).getByRole('button', { name: 'Hide Hub from canvas' }));
  // Hiding is a view-only change, not a model write.
  expect(onChange.mock.calls.length).toBe(callsBeforeHide);
  expect(within(screen.getByTestId('layout-hub-hub')).getByRole('button', { name: 'Show Hub on canvas' }).getAttribute('aria-pressed')).toBe('true');
});
