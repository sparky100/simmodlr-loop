import { describe, test, expect, beforeAll, afterEach } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/react';
import VisualDesigner, { MIN_ZOOM, LOW_DETAIL_ZOOM, MID_DETAIL_ZOOM } from '../../src/ui/visual-designer/VisualDesigner.jsx';
import SubModelNode from '../../src/ui/visual-designer/nodes/SubModelNode.jsx';
import { ReactFlowProvider } from '@xyflow/react';
afterEach(() => { cleanup(); localStorage.clear(); });

const model = {
  stocks: [{ id: 's1', name: 'reservoir', units: '', initialEquation: '100' }],
  flows: [], auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [],
  graph: { nodes: {}, edges: [] },
  experimentDefaults: {},
};

function canvasWrapper(container) {
  return container.querySelector('[data-testid="design-canvas"]');
}

// Large models couldn't be fitted on screen: Fit view never zooms below
// minZoom, which was 0.5. Far out, the canvas switches to an overview look.
describe('Zooming far out', () => {
  test('the zoom floor allows a large model to be fitted, with the overview look kicking in before it', () => {
    expect(MIN_ZOOM).toBeLessThanOrEqual(0.1);
    expect(LOW_DETAIL_ZOOM).toBeGreaterThan(MIN_ZOOM);
  });

  test('the canvas tracks the zoom and switches to the overview look once zoomed far out', async () => {
    const { container, getByTitle } = render(<VisualDesigner model={model} />);
    const wrapper = canvasWrapper(container);
    await waitFor(() => expect(wrapper.style.getPropertyValue('--sd-inv-zoom')).not.toBe(''));
    expect(wrapper.classList.contains('sd-low-detail')).toBe(false);
    for (let i = 0; i < 12; i++) fireEvent.click(getByTitle('Zoom Out'));
    await waitFor(() => expect(wrapper.classList.contains('sd-low-detail')).toBe(true));
    expect(Number(wrapper.style.getPropertyValue('--sd-inv-zoom'))).toBeGreaterThan(1 / LOW_DETAIL_ZOOM);
  });
});

describe('Zooming to the mid tier (semantic zoom)', () => {
  test('the mid tier sits between the overview look and full detail', () => {
    expect(MID_DETAIL_ZOOM).toBeGreaterThan(LOW_DETAIL_ZOOM);
    expect(MID_DETAIL_ZOOM).toBeLessThan(1);
  });

  test('zooming out to the mid tier hides auxiliary names but keeps the overview look off', async () => {
    const { container, getByTitle } = render(<VisualDesigner model={model} />);
    const wrapper = canvasWrapper(container);
    await waitFor(() => expect(wrapper.style.getPropertyValue('--sd-inv-zoom')).not.toBe(''));
    expect(wrapper.classList.contains('sd-mid-detail')).toBe(false);
    for (let i = 0; i < 4; i++) fireEvent.click(getByTitle('Zoom Out'));
    await waitFor(() => expect(wrapper.classList.contains('sd-mid-detail')).toBe(true));
    expect(wrapper.classList.contains('sd-low-detail')).toBe(false);
  });
});

describe('Sub-model overview title', () => {
  test('expanded and collapsed sub-models carry a large title for the overview look', () => {
    for (const collapsed of [false, true]) {
      const { container, unmount } = render(
        <ReactFlowProvider><SubModelNode id="sm1" data={{ name: 'Heat', color: '#3498DB', collapsed, memberCount: 3 }} selected={false} /></ReactFlowProvider>
      );
      const title = container.querySelector('.sd-overview-title');
      expect(title?.textContent).toBe('Heat');
      expect(title.getAttribute('aria-hidden')).toBe('true');
      unmount();
    }
  });

  // The title was drawn at a fixed on-screen size with no width limit, so
  // far out it ran past its box and over its neighbours' titles. It now has
  // to fit its own box: the box is a CSS container (the CSS sizes the title
  // in container units and caps it at the box), and the title wraps.
  test('the title is kept inside its own box', () => {
    for (const collapsed of [false, true]) {
      const { container, unmount } = render(
        <ReactFlowProvider><SubModelNode id="sm1" data={{ name: 'Firm capacity & security of supply', color: '#3498DB', collapsed, memberCount: 3 }} selected={false} /></ReactFlowProvider>
      );
      const title = container.querySelector('.sd-overview-title');
      expect(title.parentElement.style.containerType).toBe(collapsed ? 'inline-size' : 'size');
      expect(title.style.whiteSpace).toBe('');
      unmount();
    }
  });

  test('only an expanded box is lifted above its members in the overview', () => {
    const { container: expanded } = render(
      <ReactFlowProvider><SubModelNode id="sm1" data={{ name: 'Heat', color: '#3498DB', collapsed: false, memberCount: 3 }} selected={false} /></ReactFlowProvider>
    );
    expect(expanded.querySelector('.sd-submodel-box')).not.toBeNull();
    const { container: collapsedBox } = render(
      <ReactFlowProvider><SubModelNode id="sm2" data={{ name: 'Heat', color: '#3498DB', collapsed: true, memberCount: 3 }} selected={false} /></ReactFlowProvider>
    );
    expect(collapsedBox.querySelector('.sd-submodel-box')).toBeNull();
  });
});
