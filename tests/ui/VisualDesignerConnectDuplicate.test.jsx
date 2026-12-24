import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, fireEvent, cleanup, screen, act } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';

beforeAll(() => {
  // These tests drive a real connection drag, which needs nodes measured so
  // @xyflow/react can build handleBounds for them. Measurement is fed by the
  // ResizeObserver callback reading offsetWidth/offsetHeight — jsdom has no
  // layout (0 × 0 skips the update, so the connection can never start). The
  // callback is fired on a macrotask (like a real observer) — firing it
  // synchronously is too early, before React Flow's own adoption effect has
  // populated its node lookup — and the size reads are stubbed with real
  // numbers. DOMMatrixReadOnly (used by updateNodeInternals to read the
  // viewport zoom) is also missing from jsdom.
  global.ResizeObserver = class {
    constructor(cb) { this.cb = cb; }
    observe(target) {
      setTimeout(() => {
        if (target.isConnected) this.cb([{ target }]);
      }, 0);
    }
    unobserve() {}
    disconnect() {}
  };
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 200 });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 80 });
  const rect = () => ({ width: 200, height: 80, left: 0, top: 0, right: 200, bottom: 80, x: 0, y: 0 });
  Element.prototype.getBoundingClientRect = rect;
  // The live connection's pointermove calls elementFromPoint to detect a
  // hovered target handle; jsdom has no hit-testing, so report empty canvas.
  Document.prototype.elementFromPoint = () => null;
  class DOMMatrixStub {
    constructor(transform) {
      this.m22 = 1;
      const m = transform && transform.match(/matrix\(([^)]+)\)/);
      if (m) {
        const parts = m[1].split(',').map(Number);
        if (parts.length === 6) this.m22 = parts[3];
      }
    }
  }
  window.DOMMatrixReadOnly = DOMMatrixStub;
  window.DOMMatrix = DOMMatrixStub;
});
afterEach(cleanup);


function model(links) {
  return {
    flows: [], auxiliaries: [], constants: [], tableFunctions: [], causalLinks: links,
    stocks: [
      { id: 'a1', name: 'Demand', units: '', initialEquation: '1' },
      { id: 'a2', name: 'Orders', units: '', initialEquation: '2' },
    ],
    graph: { nodes: { a1: { x: 0, y: 0 }, a2: { x: 400, y: 0 } }, edges: [] },
    experimentDefaults: {},
  };
}
const node = (c, id) => c.querySelector(`.react-flow__node[data-id="${id}"]`);

async function dragBetween(container, fromId, toId) {
  await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  const from = node(container, fromId).querySelector('.react-flow__handle.source') || node(container, fromId).querySelector('.react-flow__handle');
  const toHandles = node(container, toId).querySelectorAll('.react-flow__handle');
  const to = [...toHandles].find(h => h.classList.contains('target')) || toHandles[0];
  document.elementFromPoint = () => to;
  fireEvent.mouseDown(from, { clientX: 100, clientY: 100, button: 0 });
  fireEvent.mouseMove(document, { clientX: 500, clientY: 100, button: 0 });
  fireEvent.mouseUp(document, { clientX: 500, clientY: 100, button: 0 });
}

describe('dragging a connection between two variables', () => {
  test('adds a causal link when there is none', async () => {
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={model([])} onChange={onChange} />);
    await dragBetween(container, 'a1', 'a2');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].causalLinks).toHaveLength(1);
  });

  test('does not add a second link when the pair is already linked', async () => {
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={model([{ id: 'cl1', fromId: 'a1', toId: 'a2', polarity: '+' }])} onChange={onChange} />);
    await dragBetween(container, 'a1', 'a2');
    expect(onChange).not.toHaveBeenCalled();
  });
});
