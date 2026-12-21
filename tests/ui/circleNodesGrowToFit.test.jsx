import { describe, test, expect, beforeAll, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';
import { viewCheckbox } from './viewMenuHelpers.js';

beforeAll(() => {
  // @xyflow/react measures nodes via ResizeObserver, which jsdom doesn't
  // implement — a no-op stub is enough for a render-only smoke test.
});
afterEach(cleanup);

// One of each circle-shaped kind, each carrying a long enough name that,
// without bounds it would either overflow the circle or stretch it into an
// egg/capsule. Circle kinds stay fixed circles with the label clamped inside;
// flow is visible by default (visibleTypes starts as {stock, flow});
// auxiliary, constant, and tableFunction need widening via VariableExplorer's
// kind icons first (see showAllKinds below), same as any other test exercising
// their canvas rendering.
const LONG_NAME = 'Adequacy of the Ecosystem to Support Continued Growth';
const model = {
  stocks: [{ id: 's1', name: 'reservoir', units: '', initialEquation: '100' }],
  flows: [{ id: 'f1', name: LONG_NAME, units: '', equation: '0.1', sourceStockId: 's1', destStockId: null, biflow: false }],
  auxiliaries: [{ id: 'a1', name: LONG_NAME, units: '', equation: '0.1' }],
  constants: [{ id: 'c1', name: LONG_NAME, units: '', value: 200 }],
  tableFunctions: [{ id: 'tf1', name: LONG_NAME, units: '', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }],
  causalLinks: [], graph: { nodes: {}, edges: [] },
  experimentDefaults: {},
};

function showAllKinds(container) {
  fireEvent.click(viewCheckbox('Auxiliaries'));
  fireEvent.click(viewCheckbox('Constants'));
  fireEvent.click(viewCheckbox('Table Functions'));
}

function circleWrapper(container, nodeId) {
  // The outer, rounded div is the node's own top-level element (the
  // first/only child React Flow itself wraps around it inside
  // .react-flow__node) -- data-id is React Flow's own attribute on that
  // wrapper, so the circle div is its first element child.
  return container.querySelector(`.react-flow__node[data-id="${nodeId}"] > div`);
}

describe('Circle-shaped nodes stay circular with a long name', () => {
  test('each circle kind keeps equal fixed width and height, so a long name cannot stretch it into an egg or capsule', () => {
    const { container } = render(<VisualDesigner model={model} />);
    showAllKinds(container);
    // flow is deliberately excluded here (2G3 -- it's a rect now, not a
    // circle) -- see the dedicated flow test below.
    const expectations = [
      { id: 'a1', diameter: '84px' },  // auxiliary
      { id: 'c1', diameter: '76px' },  // constant
      { id: 'tf1', diameter: '76px' }, // tableFunction
    ];
    for (const { id, diameter } of expectations) {
      const el = circleWrapper(container, id);
      expect(el).toBeTruthy();
      expect(el.style.width).toBe(diameter);
      expect(el.style.height).toBe(diameter);
      expect(el.style.borderRadius).toBe('50%');
    }
  });

  // 2G3 (ADR-031/UX-01): flow's grow-to-fit shape changed from a circle to
  // a fixed-width rect (see nodeShapes.js's NODE_SHAPES.flow and
  // FlowNode.jsx) -- a long name now wraps and grows the box DOWNWARD
  // under the valve glyph (label below, not centered inside a shrinking
  // circle), so this needs its own assertions rather than reusing the
  // diameter-based check above.
  test('flow keeps a fixed width and grows only its minHeight, so a long wrapped name grows downward under the valve instead of overflowing sideways', () => {
    const { container } = render(<VisualDesigner model={model} />);
    showAllKinds(container);
    const el = circleWrapper(container, 'f1');
    expect(el).toBeTruthy();
    expect(el.style.width).toBe('88px'); // fixed -- NODE_SHAPES.flow.width
    expect(el.style.minHeight).toBe('76px'); // NODE_SHAPES.flow.height, not a fixed height
    expect(el.style.height).toBe(''); // not a fixed height -- would prevent growth
  });

  test('circle kinds clamp long labels to three lines with ellipsis while keeping the full name in the DOM', () => {
    const { container } = render(<VisualDesigner model={model} />);
    showAllKinds(container);
    for (const id of ['a1', 'c1', 'tf1']) {
      const label = circleWrapper(container, id).querySelector('[style*="-webkit-line-clamp"], [style*="WebkitLineClamp"]');
      // The label is the element carrying the 3-line clamp; its text stays
      // complete in the DOM for tooltips/screen readers.
      expect(label).toBeTruthy();
      expect(label.textContent).toBe(LONG_NAME);
    }
  });

  test('each kind still renders its full (long) name in the DOM, not silently dropped', () => {
    const { container, getAllByText } = render(<VisualDesigner model={model} />);
    showAllKinds(container);
    // getAllByText, not getByText -- all four nodes share the exact same
    // LONG_NAME text, so there are at least 4 matches (VariableExplorer's
    // own list row for each also shows it once widened into view, so the
    // exact count depends on incidental panel structure, not what this
    // test actually checks -- that the name isn't truncated/dropped).
    expect(getAllByText(LONG_NAME).length).toBeGreaterThanOrEqual(4);
  });

  test('a pathologically long name (150+ chars) still renders without throwing', () => {
    const pathological = 'A'.repeat(160);
    const longModel = { ...model, auxiliaries: [{ id: 'a1', name: pathological, units: '', equation: '0.1' }] };
    expect(() => {
      const { container } = render(<VisualDesigner model={longModel} />);
      showAllKinds(container);
    }).not.toThrow();
  });

  // Regression: the constant value line rendered `String(value)` with no
  // width cap, so a value longer than ~9 digits spilled past the 76px
  // circle's border (the long-name case was fixed by grow-to-fit; the value
  // line had its own overflow). Long values now compact to exponential
  // notation on the badge, with the full precision + units in a tooltip.
  test('a long constant value compacts to exponential notation on the badge, full value stays in its tooltip', () => {
    const bigModel = { ...model, constants: [{ id: 'c1', name: 'cap', units: 'people', value: 1234567890123 }] };
    const { container } = render(<VisualDesigner model={bigModel} />);
    showAllKinds(container);
    const node = circleWrapper(container, 'c1');
    expect(node).toBeTruthy();
    expect(node.textContent).toContain('1.23e+12');
    expect(node.textContent).not.toContain('1234567890123');
    const valueLine = node.querySelector('div[title^="="]');
    expect(valueLine).toBeTruthy();
    expect(valueLine.title).toContain('1234567890123');
    expect(valueLine.title).toContain('people');
  });

  test('a subscripted constant (value is a per-element object) omits the value badge entirely instead of rendering "[object Object]"', () => {
    const subModel = { ...model, constants: [{ id: 'c1', name: 'cap', units: '', value: { North: 1, South: 2 } }] };
    const { container } = render(<VisualDesigner model={subModel} />);
    showAllKinds(container);
    const node = circleWrapper(container, 'c1');
    expect(node.textContent).not.toContain('[object Object]');
  });
});
