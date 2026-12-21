import { describe, test, expect, beforeAll, afterEach } from 'vitest';
import { render, fireEvent, cleanup, screen, waitFor } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';
import { detectLoops } from '../../src/engine/loops.js';
import { openViewMenu } from './viewMenuHelpers.js';

beforeAll(() => {
  Element.prototype.scrollIntoView = () => {}; // jsdom — selecting a row scrolls it into view
});
afterEach(() => { cleanup(); localStorage.clear(); });

const model = {
  id: 'm-hide',
  stocks: [
    { id: 's1', name: 'reservoir', units: '', initialEquation: '100' },
    { id: 's2', name: 'basin', units: '', initialEquation: '0' },
  ],
  flows: [{ id: 'f1', name: 'transfer', units: '', equation: 'reservoir * 0.1', sourceStockId: 's1', destStockId: 's2', biflow: false }],
  auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [],
  graph: { nodes: {}, edges: [] },
  experimentDefaults: {},
};

const node = (container, id) => container.querySelector(`.react-flow__node[data-id="${id}"]`);

// pop -> births -> pop is a reinforcing loop (same fixture as
// VisualDesignerLoopHighlight.test.jsx) — used below for the loop-mode case.
const loopModel = {
  id: 'hl1',
  stocks: [{ id: 'pop', name: 'pop', initialEquation: '100' }, { id: 'c', name: 'other', initialEquation: '1' }],
  flows: [{ id: 'births', name: 'births', equation: 'pop * 0.1', sourceStockId: null, destStockId: 'pop' }],
  auxiliaries: [], constants: [], tableFunctions: [],
  causalLinks: [{ id: 'cl1', fromId: 'pop', toId: 'births', polarity: '+' }],
  graph: { nodes: { pop: { x: 0, y: 0 }, births: { x: -200, y: 0 }, c: { x: 300, y: 200 } }, edges: [] },
  experimentDefaults: {},
};

function explorerRow(name) {
  if (!screen.queryByLabelText(`Open ${name} details`)) fireEvent.click(screen.getByTitle('Expand Variable Explorer'));
  return screen.getByLabelText(`Open ${name} details`);
}

function hideFromExplorer(name) {
  fireEvent.mouseEnter(explorerRow(name));
  fireEvent.click(screen.getByLabelText(`Hide ${name}`));
}

describe('Hiding single elements from the canvas', () => {
  test("the explorer's eye hides one element; its neighbour shows a badge that brings it back", async () => {
    const { container } = render(<VisualDesigner model={model} onChange={() => {}} />);
    await waitFor(() => expect(node(container, 's2')).toBeTruthy());

    hideFromExplorer('basin');
    await waitFor(() => expect(node(container, 's2')).toBeNull());
    expect(node(container, 's1')).toBeTruthy();
    // The hidden row stays in the explorer, dimmed, with its eye showing.
    expect(screen.getByLabelText('Show basin').getAttribute('aria-pressed')).toBe('true');

    // (Queried directly: React Flow keeps unmeasured nodes visibility:hidden
    // in jsdom, which role queries skip.)
    const badge = container.querySelector('[aria-label^="Linked to 1 hidden element: basin"]');
    expect(node(container, 'f1').contains(badge)).toBe(true);
    fireEvent.click(badge);
    await waitFor(() => expect(node(container, 's2')).toBeTruthy());
    expect(container.querySelector('[aria-label*="hidden element"]')).toBeNull();
  });

  test('right-click → Hide from canvas hides the node in Design', async () => {
    const { container } = render(<VisualDesigner model={model} onChange={() => {}} />);
    await waitFor(() => expect(node(container, 's1')).toBeTruthy());
    fireEvent.contextMenu(node(container, 's1'));
    fireEvent.click(screen.getByText('Hide from canvas'));
    await waitFor(() => expect(node(container, 's1')).toBeNull());
  });

  test('hidden elements are remembered per model and the View menu can show them all again', async () => {
    const first = render(<VisualDesigner model={model} onChange={() => {}} />);
    await waitFor(() => expect(node(first.container, 's2')).toBeTruthy());
    hideFromExplorer('basin');
    await waitFor(() => expect(node(first.container, 's2')).toBeNull());
    first.unmount();

    const { container } = render(<VisualDesigner model={model} onChange={() => {}} />);
    await waitFor(() => expect(node(container, 's1')).toBeTruthy());
    expect(node(container, 's2')).toBeNull();

    const menu = openViewMenu();
    expect(menu.getByText('1 hidden individually')).toBeTruthy();
    fireEvent.click(menu.getByRole('button', { name: 'Show all' }));
    await waitFor(() => expect(node(container, 's2')).toBeTruthy());
  });

  test('Design and the Run diagram keep separate hidden lists', async () => {
    const design = render(<VisualDesigner model={model} onChange={() => {}} />);
    await waitFor(() => expect(node(design.container, 's2')).toBeTruthy());
    hideFromExplorer('basin');
    await waitFor(() => expect(node(design.container, 's2')).toBeNull());
    design.unmount();

    const { container } = render(<VisualDesigner model={model} readOnly />);
    await waitFor(() => expect(node(container, 's2')).toBeTruthy());
  });

  test('Locate on canvas does NOT unhide a hidden element — only the eye (or a badge/Show all) brings it back', async () => {
    const { container } = render(<VisualDesigner model={model} onChange={() => {}} />);
    await waitFor(() => expect(node(container, 's2')).toBeTruthy());
    hideFromExplorer('basin');
    await waitFor(() => expect(node(container, 's2')).toBeNull());

    fireEvent.mouseEnter(explorerRow('basin'));
    fireEvent.click(screen.getByTitle('Locate basin on canvas'));
    // The row is selected (the Inspector's scope switches to it), but the
    // element stays hidden and the eye stays pressed:
    await waitFor(() => expect(screen.getByLabelText('Show basin').getAttribute('aria-pressed')).toBe('true'));
    expect(node(container, 's2')).toBeNull();
  });

  test('showing one loop (highlightLoopId) still respects the hidden list', async () => {
    // Loop canvas is the Run/readOnly surface: seed ITS view-prefs key with
    // a hidden loop member (births), then show the loop it belongs to.
    localStorage.setItem('sd.runViewPrefs.hl1', JSON.stringify({ hiddenElementIds: ['births'] }));
    const loop = detectLoops(loopModel).reinforcing[0];
    const { container } = render(<VisualDesigner model={loopModel} readOnly highlightLoopId={loop.stableId} />);
    await waitFor(() => expect(node(container, 'pop')).toBeTruthy());
    // Old behaviour: the loop mode ignored the list and drew it anyway.
    expect(node(container, 'births')).toBeNull();
    // The View menu still reports the hidden element while a loop is shown...
    const menu = openViewMenu();
    expect(menu.getByText('1 hidden individually')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    // ...and the hidden member's shown neighbours still carry the badge that
    // brings it back.
    expect(container.querySelector('[aria-label^="Linked to 1 hidden element"]')).toBeTruthy();
  });
});
