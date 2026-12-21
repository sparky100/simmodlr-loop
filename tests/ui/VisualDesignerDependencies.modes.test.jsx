import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { makeModel, makeAuxiliary, makeConstant } from '../helpers/builders.js';
import { render, screen, fireEvent, cleanup, act, waitFor, within } from '@testing-library/react';

const capture = vi.hoisted(() => ({ author: null, dependency: null, authorInstance: null, dependencyInstance: null }));
const exportImage = vi.hoisted(() => vi.fn());
vi.mock('../../src/ui/visual-designer/canvasExport.js', () => ({ getModelImageDataUrl: (...args) => exportImage(...args) }));
vi.mock('@xyflow/react', async importOriginal => {
  const actual = await importOriginal();
  const { createElement } = await import('react');
  return { ...actual, ReactFlow: props => {
    capture[props.nodeTypes ? 'author' : 'dependency'] = props;
    return createElement(actual.ReactFlow, { ...props, onInit: instance => {
      if (props.nodeTypes) capture.authorInstance = instance;
      else {
        instance.setViewport = vi.fn(instance.setViewport);
        capture.dependencyInstance = instance;
      }
      props.onInit?.(instance);
    } });
  } };
});
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';
import { layoutFocusedDependencies } from '../../src/ui/visual-designer/focusedDependencyLayout.js';
import { buildFocusedDependencyGraph, buildFocusedBothGraph, buildFocusedInfluenceIndex, buildFocusedInfluenceGraph } from '../../src/ui/visual-designer/focusedDependencyGraph.js';
import { PALETTES, ThemeProvider } from '../../src/ui/shared/ThemeContext.jsx';
afterEach(() => { cleanup(); localStorage.clear(); capture.author = null; capture.dependency = null; capture.authorInstance = null; capture.dependencyInstance = null; exportImage.mockReset(); });

const model = makeModel({
  id: 'dependency-view-test',
  auxiliaries: [
    makeAuxiliary({ id: 'target', name: 'Target', equation: 'Input * 2' }),
    makeAuxiliary({ id: 'input', name: 'Input', equation: 'Base + 1' }),
    makeAuxiliary({ id: 'other', name: 'Other', equation: '1' }),
  ],
  constants: [makeConstant({ id: 'base', name: 'Base', value: 3 })],
  graph: { nodes: { target: { x: 530, y: 260 }, input: { x: 110, y: 90 }, other: { x: 850, y: 500 }, base: { x: 30, y: 400 } }, edges: [] },
});
function selectTarget() {
  act(() => capture.author.onNodeClick({}, { id: 'target' }));
}
function enterBoth() { selectTarget(); fireEvent.click(within(screen.getByTestId('design-canvas')).getByRole('button', { name: 'Explore connections', exact: true })); }
// The product default is Both; most of these cases exercise one direction, so
// they select Dependencies explicitly after opening.
function enter() { enterBoth(); setDirection('dependencies'); }
function choose(id) {
  act(() => capture.dependency.onNodeClick({}, capture.dependency.nodes.find(node => node.id === id)));
}
const visibleIds = () => capture.dependency.nodes.map(node => node.id).sort();
const branched = { ...model, auxiliaries: [
  { id: 'target', name: 'Target', equation: 'Left + Right' },
  { id: 'left', name: 'Left', equation: 'Shared' },
  { id: 'right', name: 'Right', equation: 'Shared' },
  { id: 'shared', name: 'Shared', equation: 'Deep' },
  { id: 'deep', name: 'Deep', equation: 'Base' },
] };
const downstream = { ...branched, auxiliaries: branched.auxiliaries.map(node => ({ ...node,
  equation: node.id === 'target' ? 'Base' : ['left', 'right'].includes(node.id) ? 'Target' : node.id === 'shared' ? 'Left + Right' : 'Shared',
})) };
function setDirection(direction) {
  fireEvent.change(screen.getByRole('combobox', { name: 'Exploration direction' }), { target: { value: direction } });
}
function setArrangement(arrangeBy) {
  fireEvent.change(screen.getByRole('combobox', { name: 'Arrange by' }), { target: { value: arrangeBy } });
}

describe("Design dependency view", () => {
test.each([
    ['dark', PALETTES.dark], ['light', PALETTES.light], ['high-contrast-dark', PALETTES.highContrastDark],
  ])('every variable type keeps its icon and Design colours in %s, including expanded dependencies and selection', (themeId, palette) => {
    const typed = { ...model,
      stocks: [{ id: 'stock', name: 'Amount', initialEquation: '0' }],
      flows: [{ id: 'flow', name: 'Rate', equation: '1' }],
      auxiliaries: [{ id: 'target', name: 'Target', equation: 'Amount + Rate + Input' },
        { id: 'input', name: 'Input', equation: 'Base + Curve' }],
      tableFunctions: [{ id: 'curve', name: 'Curve', xyData: [[0, 0], [1, 1]] }],
    };
    render(<ThemeProvider themeId={themeId}><VisualDesigner model={typed} onChange={vi.fn()} /></ThemeProvider>);
    enter(); choose('input');
    fireEvent.click(within(screen.getByRole('region', { name: 'Dependency view' })).getByRole('button', { name: 'Expand Input' }));
    const region = screen.getByRole('region', { name: 'Dependency view' });
    for (const [id, name, type, colorKey] of [
      ['stock', 'Amount', 'Stock', 'sdStock'], ['flow', 'Rate', 'Flow', 'sdFlow'], ['input', 'Input', 'Auxiliary', 'sdAux'],
      ['base', 'Base', 'Constant', 'sdConstant'], ['curve', 'Curve', 'Table Function', 'sdTable'],
    ]) {
      const node = region.querySelector(`.react-flow__node[data-id="${id}"]`);
      expect(within(node).getByText(type)).toBeTruthy();
      expect(within(node).getByText(name).tagName).toBe('STRONG');
      expect(node.querySelector('svg')).toBeTruthy();
      if (id !== 'input') expect(node.querySelector('button')).toBeNull();
      const colors = palette[colorKey];
      const rendered = capture.dependency.nodes.find(node => node.id === id);
      expect(rendered.style.background).toBe(colors.fill);
      expect(rendered.style.borderColor).toBe(colors.border);
      expect(rendered.style.color).toBe(palette.text);
      const styled = rendered.data.label.props.children.find(child => child?.props?.style?.color);
      expect(styled.props.style.color).toBe(colors.text);
      // Selection keeps the type fill/border and uses Design's visible ring.
      choose(id);
      expect(node.classList.contains('selected')).toBe(true);
      expect(node.style.getPropertyValue('--xy-node-boxshadow-selected')).toBe(`0 0 0 2px ${colors.border}, 0 0 12px ${colors.border}44`);
      expect(capture.dependency.nodes.find(node => node.id === id).style).toEqual(rendered.style);
    }
    choose('target');
    const target = region.querySelector('.react-flow__node[data-id="target"]');
    expect(target.classList.contains('selected')).toBe(true);
    expect(target.style.getPropertyValue('--xy-node-boxshadow-selected')).toContain(palette.sdAux.border);
    expect(screen.getByTitle('Dependencies of Target')).toBeTruthy();
  });

test('feedback cycles are marked, finite, and removable by collapse', () => {
    const cyclic = { ...model, auxiliaries: [
      { id: 'target', name: 'Target', equation: 'A' },
      { id: 'a', name: 'A', equation: 'B' },
      { id: 'b', name: 'B', equation: 'A' },
    ] };
    render(<VisualDesigner model={cyclic} onChange={vi.fn()} />);
    enter(); choose('a'); fireEvent.click(within(screen.getByRole('region', { name: 'Dependency view' })).getByRole('button', { name: 'Expand A' }));
    choose('b'); fireEvent.click(within(screen.getByRole('region', { name: 'Dependency view' })).getByRole('button', { name: 'Expand B' }));
    expect(visibleIds()).toEqual(['a', 'b', 'target']);
    expect(capture.dependency.edges.filter(edge => edge.cycle)).toHaveLength(2);
    expect(capture.dependency.edges.filter(edge => edge.cycle).every(edge => edge.label.includes('feedback') && edge.style.strokeDasharray)).toBe(true);
    expect(screen.getByLabelText(/Dashed edges show feedback/)).toBeTruthy();
    choose('a'); fireEvent.click(within(screen.getByRole('region', { name: 'Dependency view' })).getByRole('button', { name: 'Collapse A' }));
    expect(visibleIds()).toEqual(['a', 'target']);
    expect(capture.dependency.edges.some(edge => edge.cycle)).toBe(false);
    fireEvent.click(within(screen.getByRole('region', { name: 'Dependency view' })).getByRole('button', { name: 'Expand A' }));
    choose('b'); expect(within(screen.getByRole('region', { name: 'Dependency view' })).getByRole('button', { name: 'Expand B' })).toBeTruthy();
  });

test('Influences starts one level downstream and supports inline expansion, shared branches, collapse and Inspector selection', async () => {
    const onChange = vi.fn(), onSelect = vi.fn();
    const before = JSON.stringify(downstream);
    render(<VisualDesigner model={downstream} onChange={onChange} onCanvasNodeSelect={onSelect} />);
    enter();
    expect(screen.getByRole('combobox', { name: 'Exploration direction' }).value).toBe('dependencies');
    expect(visibleIds()).toEqual(['base', 'target']);
    setDirection('influences');
    expect(screen.getByTitle('Influences of Target')).toBeTruthy();
    expect(visibleIds()).toEqual(['left', 'right', 'target']);
    expect(capture.dependency.edges.map(edge => [edge.source, edge.target]).sort()).toEqual([['target', 'left'], ['target', 'right']]);
    const layout = layoutFocusedDependencies(buildFocusedInfluenceGraph(buildFocusedInfluenceIndex(downstream), 'target'));
    for (const node of capture.dependency.nodes) expect(node.position).toEqual(layout.positions[node.id]);
    onSelect.mockClear();
    fireEvent.click(await screen.findByLabelText('Expand influences of Left'));
    expect(visibleIds()).toEqual(['left', 'right', 'shared', 'target']);
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByLabelText('Expand influences of Right'));
    fireEvent.click(await screen.findByLabelText('Expand influences of Shared'));
    expect(visibleIds()).toEqual(['deep', 'left', 'right', 'shared', 'target']);
    choose('shared');
    expect(onSelect).toHaveBeenLastCalledWith('shared', 'auxiliary');
    expect(screen.getByRole('tab', { name: 'Variable' }).getAttribute('aria-selected')).toBe('true');
    choose('left'); fireEvent.click(within(screen.getByRole('region', { name: 'Dependency view' })).getByRole('button', { name: 'Collapse Left' }));
    expect(visibleIds()).toContain('deep');
    choose('right'); fireEvent.click(within(screen.getByRole('region', { name: 'Dependency view' })).getByRole('button', { name: 'Collapse Right' }));
    expect(visibleIds()).toEqual(['left', 'right', 'target']);
    fireEvent.click(await screen.findByLabelText('Expand influences of Left'));
    expect(visibleIds()).toEqual(['left', 'right', 'shared', 'target']);
    choose('shared'); fireEvent.click(screen.getByRole('button', { name: 'Refocus on Shared' }));
    setDirection('influences');
    expect(screen.getByTitle('Influences of Shared')).toBeTruthy();
    expect(visibleIds()).toEqual(['deep', 'shared']);
    fireEvent.click(screen.getByRole('button', { name: '← Back' }));
    expect(screen.getByTitle('Dependencies and influences of Target')).toBeTruthy();
    expect(visibleIds()).toEqual(['base', 'left', 'right', 'shared', 'target']);
    expect(capture.dependency.nodes.find(node => node.id === 'shared').selected).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
    expect(JSON.stringify(downstream)).toBe(before);
  });

test('switching direction resets branches around the same target; Back restores each focus direction and viewport', async () => {
    const onChange = vi.fn();
    render(<VisualDesigner model={model} onChange={onChange} />);
    const authorViewport = { x: 90, y: -60, zoom: 0.5 };
    await waitFor(() => expect(capture.authorInstance).toBeTruthy());
    const author = capture.authorInstance;
    vi.spyOn(author, 'getViewport').mockReturnValue(authorViewport);
    vi.spyOn(author, 'setViewport');
    enter(); choose('input');
    fireEvent.click(within(screen.getByRole('region', { name: 'Dependency view' })).getByRole('button', { name: 'Expand Input' }));
    fireEvent.click(screen.getByRole('button', { name: 'Refocus on Input' }));
    const oldInstance = capture.dependencyInstance;
    setDirection('influences');
    expect(screen.getByTitle('Influences of Input')).toBeTruthy();
    expect(visibleIds()).toEqual(['input', 'target']);
    const viewport = { x: -28, y: 45, zoom: 0.8 };
    await waitFor(() => expect(capture.dependencyInstance).not.toBe(oldInstance));
    vi.spyOn(capture.dependencyInstance, 'getViewport').mockReturnValue(viewport);
    choose('target'); fireEvent.click(screen.getByRole('button', { name: 'Refocus on Target' }));
    setDirection('influences');
    expect(screen.getByTitle('Influences of Target')).toBeTruthy();
    expect(visibleIds()).toEqual(['target']);
    setDirection('dependencies');
    expect(screen.getByTitle('Dependencies of Target')).toBeTruthy();
    expect(visibleIds()).toEqual(['input', 'target']);
    choose('input'); fireEvent.click(within(screen.getByRole('region', { name: 'Dependency view' })).getByRole('button', { name: 'Expand Input' }));
    setDirection('influences'); setDirection('dependencies');
    expect(visibleIds()).toEqual(['input', 'target']);
    fireEvent.click(screen.getByRole('button', { name: '← Back' }));
    expect(screen.getByTitle('Dependencies and influences of Input')).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Exploration direction' }).value).toBe('both');
    await waitFor(() => expect(capture.dependencyInstance.setViewport).toHaveBeenCalledWith(viewport));
    fireEvent.click(screen.getByRole('button', { name: '← Back' }));
    expect(screen.getByTitle('Dependencies and influences of Target')).toBeTruthy();
    expect(visibleIds()).toEqual(['base', 'input', 'target']);
    fireEvent.click(screen.getByRole('button', { name: 'Exit dependency view' }));
    expect(author.setViewport).toHaveBeenCalledWith(authorViewport);
    enter();
    expect(screen.getByRole('combobox', { name: 'Exploration direction' }).value).toBe('dependencies');
    expect(onChange).not.toHaveBeenCalled();
  });

test('Influences marks feedback and reacts to equation edits without following manual causal links', async () => {
    const cyclic = { ...model, auxiliaries: [
      { id: 'target', name: 'Target', equation: 'Input' }, { id: 'input', name: 'Input', equation: 'Target' },
      { id: 'other', name: 'Other', equation: '1' },
    ], causalLinks: [{ id: 'manual', fromId: 'target', toId: 'other', polarity: '+' }] };
    const { rerender } = render(<VisualDesigner model={cyclic} onChange={vi.fn()} />);
    enter(); setDirection('influences');
    expect(visibleIds()).toEqual(['input', 'target']);
    fireEvent.click(await screen.findByLabelText('Expand influences of Input'));
    expect(capture.dependency.edges).toHaveLength(2);
    expect(capture.dependency.edges.every(edge => edge.cycle && edge.style.strokeDasharray)).toBe(true);
    expect(screen.getByLabelText(/Dashed edges show feedback/)).toBeTruthy();
    const edited = { ...cyclic, auxiliaries: cyclic.auxiliaries.map(node => node.id === 'input' ? { ...node, equation: '1' } : node) };
    rerender(<VisualDesigner model={edited} onChange={vi.fn()} />);
    expect(visibleIds()).toEqual(['target']);
    expect(capture.dependency.edges).toEqual([]);
    expect(screen.queryByLabelText(/Dashed edges show feedback/)).toBeNull();
  });

test.each(['dependencies', 'influences'])('%s arrangement preserves selection, expanded branches, colours and relationships', async direction => {
    const source = direction === 'influences' ? downstream : branched;
    const grouped = { ...source, subModels: [{ id: 'z', name: 'Zulu group' }, { id: 'a', name: 'Alpha group' }],
      auxiliaries: source.auxiliaries.map(node => ({ ...node, subModelId: node.id === 'left' ? 'z' : 'a' })) };
    const onChange = vi.fn(), onSelect = vi.fn();
    const before = JSON.stringify(grouped);
    const { rerender } = render(<VisualDesigner model={grouped} onChange={onChange} onCanvasNodeSelect={onSelect} />);
    enter();
    if (direction === 'influences') setDirection(direction);
    expect(screen.getByRole('combobox', { name: 'Arrange by' }).value).toBe(direction === 'influences' ? 'sub-model' : 'alphabetical');
    expect(within(screen.getByRole('combobox', { name: 'Arrange by' })).getAllByRole('option').map(option => option.textContent)).toEqual([
      'By relationship', 'By sub-model', 'Alphabetical',
    ]);
    fireEvent.click(await screen.findByLabelText(`Expand ${direction} of Left`));
    choose('left');
    const ids = visibleIds(), edges = capture.dependency.edges;
    const styles = capture.dependency.nodes.map(node => [node.id, node.style]);
    onSelect.mockClear();
    const graph = direction === 'influences' ? buildFocusedInfluenceGraph(buildFocusedInfluenceIndex(grouped), 'target', ['left'])
      : buildFocusedDependencyGraph(grouped, 'target', ['left']);
    for (const arrangeBy of ['relationship', 'sub-model', 'alphabetical']) {
      setArrangement(arrangeBy);
      expect(visibleIds()).toEqual(ids);
      expect(capture.dependency.edges).toBe(edges);
      expect(capture.dependency.nodes.map(node => [node.id, node.style])).toEqual(styles);
      expect(capture.dependency.nodes.find(node => node.id === 'left').selected).toBe(true);
      expect(screen.getByTitle(`${direction === 'influences' ? 'Influences' : 'Dependencies'} of Target`)).toBeTruthy();
      const positions = Object.fromEntries(capture.dependency.nodes.map(node => [node.id, node.position]));
      expect(positions).toEqual(layoutFocusedDependencies(graph, { arrangeBy, model: grouped }).positions);
      expect(positions.left.y < positions.right.y).toBe(arrangeBy !== 'sub-model');
    }
    setArrangement('sub-model');
    fireEvent.click(await screen.findByLabelText(`Expand ${direction} of Shared`));
    expect(visibleIds()).toContain('deep');
    const positions = capture.dependency.nodes.map(node => [node.id, node.position]);
    rerender(<VisualDesigner model={grouped} onChange={onChange} onCanvasNodeSelect={onSelect} />);
    expect(capture.dependency.nodes.map(node => [node.id, node.position])).toEqual(positions);
    fireEvent.click(within(screen.getByRole('region', { name: 'Dependency view' })).getByRole('button', { name: 'Collapse Left' }));
    expect(visibleIds()).toEqual(['left', 'right', 'target']);
    expect(screen.getByRole('combobox', { name: 'Arrange by' }).value).toBe('sub-model');
    fireEvent.click(await screen.findByLabelText(`Expand ${direction} of Left`));
    expect(visibleIds()).toEqual(ids);
    expect(screen.getByRole('combobox', { name: 'Arrange by' }).value).toBe('sub-model');
    expect(onSelect).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    expect(JSON.stringify(grouped)).toBe(before);
  });

test.each(['dependencies', 'influences'])('%s download captures only the Focus canvas and leaves exploration unchanged', async direction => {
    exportImage.mockResolvedValue('data:image/png;base64,AAA');
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      const onChange = vi.fn();
      render(<VisualDesigner model={direction === 'influences' ? downstream : branched} onChange={onChange} />);
      enter();
      if (direction === 'influences') setDirection(direction);
      fireEvent.click(await screen.findByLabelText(`Expand ${direction} of Left`));
      setArrangement('sub-model'); choose('left');
      const nodes = capture.dependency.nodes, edges = capture.dependency.edges;
      const region = screen.getByRole('region', { name: 'Dependency view' });
      fireEvent.click(within(region).getByRole('button', { name: 'Download image' }));
      await waitFor(() => expect(click).toHaveBeenCalledOnce());
      const { root, backgroundColor } = exportImage.mock.calls[0][0];
      expect(root.current.closest('[aria-label="Dependency view"]')).toBe(region);
      expect(root.current.querySelectorAll('.react-flow')).toHaveLength(1);
      expect(document.querySelectorAll('.react-flow')).toHaveLength(2);
      expect(backgroundColor).toBe(PALETTES.dark.bg);
      expect(capture.dependency.nodes).toBe(nodes);
      expect(capture.dependency.edges).toBe(edges);
      expect(screen.getByRole('combobox', { name: 'Arrange by' }).value).toBe('sub-model');
      expect(onChange).not.toHaveBeenCalled();
      expect(region.querySelector('.react-flow__node[data-id="left"] button').hasAttribute('data-html2canvas-ignore')).toBe(true);
    } finally { click.mockRestore(); }
  });
});
