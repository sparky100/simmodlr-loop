// The dependency view's loop mode: one loop on its own, opened from the Loop
// Inspector or the canvas Focus button. The canvas highlighting is unchanged.
import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react';

const capture = vi.hoisted(() => ({ author: null, dependency: null }));
vi.mock('@xyflow/react', async importOriginal => {
  const actual = await importOriginal();
  const { createElement } = await import('react');
  return { ...actual, ReactFlow: props => {
    capture[props.nodeTypes ? 'author' : 'dependency'] = props;
    return createElement(actual.ReactFlow, props);
  } };
});
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';
import FocusedDependencyView from '../../src/ui/visual-designer/FocusedDependencyView.jsx';
import { PALETTES } from '../../src/ui/shared/ThemeContext.jsx';
import { detectLoops } from '../../src/engine/loops.js';
import { loopTargetId } from '../../src/ui/visual-designer/focusedLoopGraph.js';
import { LoopRankingContext } from '../../src/ui/visual-designer/loopRankingContext.js';
import { toggleViewOption, closeViewMenu, viewCheckbox } from './viewMenuHelpers.js';

let mobile = false;
beforeAll(() => {
  window.matchMedia = query => ({ matches: mobile && query.includes('max-width: 640px'), media: query,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
});
afterEach(() => { cleanup(); localStorage.clear(); capture.author = null; capture.dependency = null; mobile = false; });

const model = {
  id: 'loop-focus-test',
  stocks: [{ id: 'population', name: 'Population', initialEquation: '100' }],
  flows: [
    { id: 'births', name: 'Births', equation: 'Population * birth_rate * Room', destStockId: 'population' },
    { id: 'deaths', name: 'Deaths', equation: 'Population / lifetime', sourceStockId: 'population' },
  ],
  auxiliaries: [
    { id: 'crowding', name: 'Crowding', equation: 'Population / capacity' },
    { id: 'room', name: 'Room', equation: 'IF_THEN_ELSE(Crowding > 1, 0, 1)' },
  ],
  constants: [
    { id: 'birth_rate', name: 'birth_rate', value: 0.1 },
    { id: 'lifetime', name: 'lifetime', value: 50 },
    { id: 'capacity', name: 'capacity', value: 1000 },
  ],
  causalLinks: [{ id: 'l1', fromId: 'crowding', toId: 'room', polarity: '-' }],
  tableFunctions: [],
  graph: { nodes: { population: { x: 300, y: 200 }, births: { x: 100, y: 200 }, deaths: { x: 500, y: 200 },
    crowding: { x: 300, y: 50 }, room: { x: 150, y: 50 }, birth_rate: { x: 50, y: 300 }, lifetime: { x: 550, y: 300 }, capacity: { x: 400, y: 20 } }, edges: [] },
  experimentDefaults: {},
};
const loops = (() => { const found = detectLoops(model); return [...found.reinforcing, ...found.balancing]; })();
const crowdingLoop = loops.find(loop => loop.nodeIds.includes('crowding'));
const deathsLoop = loops.find(loop => loop.nodeIds.includes('deaths'));

function renderView(props = {}) {
  const onSelect = vi.fn(), onRefocus = vi.fn(), onExit = vi.fn();
  const utils = render(<FocusedDependencyView model={model} targetId={loopTargetId(crowdingLoop)} loops={loops}
    palette={PALETTES.light} onSelect={onSelect} onRefocus={onRefocus} onExit={onExit} {...props} />);
  return { ...utils, onSelect, onRefocus, onExit };
}

describe('loop mode of the dependency view', () => {
  test('shows only the loop, titled and typed like the Loop Inspector, with no direction or arrangement', () => {
    renderView();
    const region = screen.getByRole('region', { name: 'Dependency view' });
    expect(within(region).getByText(`Loop · ${crowdingLoop.label}`)).toBeTruthy();
    expect(screen.getByTestId('loop-type-chip').textContent).toBe(`${crowdingLoop.label} · Balancing`);
    expect(capture.dependency.nodes.map(node => node.id)).toEqual(['population', 'crowding', 'room', 'births']);
    expect(screen.queryByRole('combobox', { name: 'Arrange by' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Exploration direction' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Exit dependency view' })).toBeTruthy();
  });

  test('a two-variable loop sits side by side with arcing links and its type in the middle', () => {
    renderView({ targetId: loopTargetId(deathsLoop) });
    const [left, right] = capture.dependency.nodes;
    expect(left.position.y).toBe(right.position.y);
    expect(left.position.x).toBeLessThan(right.position.x);
    expect(capture.dependency.edges.map(edge => edge.type)).toEqual(['loopArc', 'loopArc']);
    expect(capture.dependency.edgeTypes.loopArc).toBeTypeOf('function');
    const marker = screen.getByTestId('loop-centre-marker');
    expect(marker.getAttribute('aria-label')).toBe('balancing loop');
    expect(marker.textContent).toBe('↻B');
  });

  test('on a phone a short loop is still a ring with arcs and a centre marker, in smaller boxes', () => {
    mobile = true;
    renderView();
    expect(capture.dependency.edges.every(edge => edge.type === 'loopArc')).toBe(true);
    expect(screen.getByTestId('loop-centre-marker')).toBeTruthy();
    expect(capture.dependency.nodes[0].style.width).toBeLessThan(150);
  });

  test('labels each link with its sign, and says which signs are not checked', () => {
    renderView();
    const labels = capture.dependency.edges.map(edge => edge.label);
    expect(labels).toEqual(['+ raises', '− lowers · sign not checked', '? sign not checked', '+ inflow']);
    const summary = screen.getByTestId('loop-summary').textContent;
    expect(summary).toContain('Balancing (polarity uncertain) · 4 variables.');
    expect(summary).toContain('Follow the arrows round: no − links or an even number makes a loop reinforcing, an odd number makes it balancing.');
    expect(summary).toContain("2 links' signs aren't checked, drawn dotted: Crowding → Room, Room → Births. Select one to set or confirm its sign.");
  });

  test('a checked loop has no unchecked line', () => {
    renderView({ targetId: loopTargetId(deathsLoop) });
    expect(screen.getByTestId('loop-summary').textContent).toBe('Balancing · 2 variables. Follow the arrows round: no − links or an even number makes a loop reinforcing, an odd number makes it balancing.');
    expect(capture.dependency.edges.map(edge => edge.label)).toEqual(['+ raises', '− outflow']);
  });

  test('selecting a link opens the drawn arrow, or the variable whose equation reads it', () => {
    const { onSelect } = renderView();
    fireEvent.click(screen.getByRole('button', { name: 'Crowding → Room' }));
    expect(onSelect).toHaveBeenLastCalledWith('l1', 'causalLink');
    fireEvent.click(screen.getByRole('button', { name: 'Room → Births' }));
    expect(onSelect).toHaveBeenLastCalledWith('births', 'flow');
    act(() => capture.dependency.onEdgeClick({}, capture.dependency.edges[1]));
    expect(onSelect).toHaveBeenLastCalledWith('l1', 'causalLink');
  });

  test('refocusing on a variable leaves the loop, and Back returns to it', () => {
    const { rerender, onRefocus } = renderView({ selectedId: 'room' });
    fireEvent.click(screen.getByRole('button', { name: 'Refocus on Room' }));
    expect(onRefocus).toHaveBeenLastCalledWith('room');
    const props = { model, loops, palette: PALETTES.light, onSelect: vi.fn(), onRefocus, onExit: vi.fn() };
    rerender(<FocusedDependencyView {...props} targetId="room" selectedId="room" />);
    expect(screen.getByTitle('Dependencies and influences of Room')).toBeTruthy();
    expect(screen.getByRole('button', { name: '← Back' }).title).toBe(`Back to Loop · ${crowdingLoop.label}`);
    fireEvent.click(screen.getByRole('button', { name: '← Back' }));
    expect(onRefocus).toHaveBeenLastCalledWith(loopTargetId(crowdingLoop));
  });

  test('a loop opened once can still be found for Back after the list changes', () => {
    const { rerender, onRefocus } = renderView({ selectedId: 'room' });
    fireEvent.click(screen.getByRole('button', { name: 'Refocus on Room' }));
    rerender(<FocusedDependencyView model={model} loops={[]} palette={PALETTES.light} onSelect={vi.fn()} onRefocus={onRefocus} onExit={vi.fn()} targetId="room" selectedId="room" />);
    expect(screen.getByRole('button', { name: '← Back' })).toBeTruthy();
  });

  test('on a phone the header keeps only the short line', () => {
    mobile = true;
    renderView();
    expect(screen.getByTestId('loop-summary').textContent).not.toContain('Follow the arrows round');
  });
});

describe('moving between loops', () => {
  test('a variable’s view lists the loops through it, and choosing one opens it with Back to the variable', () => {
    const { rerender, onRefocus } = renderView({ targetId: 'population' });
    const picker = screen.getByRole('combobox', { name: 'Loops through Population' });
    const options = within(picker).getAllByRole('option').map(option => option.textContent);
    expect(options[0]).toBe('Loops (3)');
    expect(options).toContain(`Population → Deaths · ${deathsLoop.label}`);
    fireEvent.change(picker, { target: { value: deathsLoop.stableId } });
    expect(onRefocus).toHaveBeenLastCalledWith(loopTargetId(deathsLoop));
    // The loop came from the picker, not the list the view was given.
    rerender(<FocusedDependencyView model={model} loops={[]} palette={PALETTES.light} onSelect={vi.fn()} onRefocus={onRefocus} onExit={vi.fn()} targetId={loopTargetId(deathsLoop)} />);
    expect(screen.getByTestId('loop-type-chip')).toBeTruthy();
    expect(screen.getByRole('button', { name: '← Back' }).title).toBe('Back to Population');
  });

  test('loops that matter in the last run come first', () => {
    const ranking = { status: 'ready', tooComplex: null, byStableId: new Map([[crowdingLoop.stableId, { ...crowdingLoop, order: 0 }]]) };
    render(<LoopRankingContext.Provider value={ranking}>
      <FocusedDependencyView model={model} targetId="population" loops={[]} palette={PALETTES.light} onSelect={vi.fn()} onRefocus={vi.fn()} onExit={vi.fn()} />
    </LoopRankingContext.Provider>);
    const options = within(screen.getByRole('combobox', { name: 'Loops through Population' })).getAllByRole('option');
    expect(options[1].value).toBe(crowdingLoop.stableId);
  });

  test('no picker for a constant or a variable on no loop', () => {
    renderView({ targetId: 'capacity' });
    expect(screen.queryByRole('combobox', { name: /Loops through/ })).toBeNull();
  });

  test('picking a link names the other loops that use it, and opens one', () => {
    const { onRefocus } = renderView();
    act(() => capture.dependency.onEdgeClick({}, capture.dependency.edges.at(-1)));
    const alsoIn = screen.getByTestId('loop-also-in');
    const births = loops.find(loop => loop.nodeIds.length === 2 && loop.nodeIds.includes('births'));
    expect(alsoIn.textContent).toBe(`Births → Population is also in: ${births.label}.`);
    fireEvent.click(within(alsoIn).getByRole('button', { name: births.label }));
    expect(onRefocus).toHaveBeenLastCalledWith(loopTargetId(births));
    act(() => capture.dependency.onEdgeClick({}, capture.dependency.edges[1]));
    expect(screen.getByTestId('loop-also-in').textContent).toBe('Crowding → Room is in no other loop.');
  });

  test('where there is no inspector, unchecked links are named but not offered', () => {
    const { onSelect } = renderView({ canOpenLinks: false });
    expect(screen.queryByRole('button', { name: 'Crowding → Room' })).toBeNull();
    expect(screen.getByTestId('loop-summary').textContent).toContain('Crowding → Room, Room → Births. Set or confirm signs in Design.');
    act(() => capture.dependency.onEdgeClick({}, capture.dependency.edges[1]));
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe('opening a loop from Design', () => {
  function selectLoop() {
    // The Model panel lists loops while causal links are shown.
    if (!viewCheckbox(/Causal links/).checked) toggleViewOption(/Causal links/);
    closeViewMenu();
    fireEvent.click(screen.getByRole('tab', { name: /^Model/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Expand Loops' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Loops through' }), { target: { value: 'crowding' } });
    const row = screen.getAllByTestId('loop-browser-row')[0];
    fireEvent.click(row.querySelector('button'));
  }

  test('the Loop Inspector offers "Explore loop", and Exit returns to the canvas with the loop still selected', () => {
    render(<VisualDesigner model={model} onChange={vi.fn()} />);
    selectLoop();
    const inspector = screen.getByRole('tabpanel', { name: 'Variable inspector' });
    fireEvent.click(within(inspector).getByRole('button', { name: 'Explore loop' }));
    const region = screen.getByRole('region', { name: 'Dependency view' });
    expect(within(region).getByTestId('loop-type-chip')).toBeTruthy();
    expect(capture.dependency.nodes.map(node => node.id)).toEqual(['population', 'crowding', 'room', 'births']);
    fireEvent.click(screen.getByRole('button', { name: 'Exit dependency view' }));
    expect(screen.queryByRole('region', { name: 'Dependency view' })).toBeNull();
    expect(within(inspector).getByRole('button', { name: 'Explore loop' })).toBeTruthy();
  });

  test('a selected loop shows a "Show all" chip on the canvas that clears it', () => {
    render(<VisualDesigner model={model} onChange={vi.fn()} />);
    expect(screen.queryByRole('status', { name: 'Highlight filter' })).toBeNull();
    selectLoop();
    const chip = screen.getByRole('status', { name: 'Highlight filter' });
    expect(chip.textContent).toMatch(/Showing loop/);
    fireEvent.click(within(chip).getByRole('button', { name: 'Show all' }));
    expect(screen.queryByRole('status', { name: 'Highlight filter' })).toBeNull();
  });

  test('Escape clears a selected loop too', () => {
    render(<VisualDesigner model={model} onChange={vi.fn()} />);
    selectLoop();
    expect(screen.getByRole('status', { name: 'Highlight filter' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('status', { name: 'Highlight filter' })).toBeNull();
  });

  test('the loop chip has "Open in Explore", which opens the loop; Exit leaves it selected', () => {
    render(<VisualDesigner model={model} onChange={vi.fn()} />);
    selectLoop();
    const chip = screen.getByRole('status', { name: 'Highlight filter' });
    fireEvent.click(within(chip).getByRole('button', { name: 'Open in Explore' }));
    expect(screen.getByTestId('loop-summary')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Exit dependency view' }));
    expect(screen.queryByTestId('loop-summary')).toBeNull();
    expect(screen.getByRole('status', { name: 'Highlight filter' })).toBeTruthy();
  });

  test('a neighbour highlight chip has no "Open in Explore"', () => {
    render(<VisualDesigner model={model} onChange={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Open in Explore' })).toBeNull();
  });
});
