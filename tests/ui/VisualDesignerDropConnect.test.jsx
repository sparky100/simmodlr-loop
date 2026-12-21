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

function baseModel() {
  return {
    stocks: [{ id: 's1', name: 'Population', units: '', initialEquation: '100' }],
    flows: [], auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [],
    graph: { nodes: {}, edges: [] },
    experimentDefaults: {},
  };
}

function canvasNode(container, variableId) {
  return container.querySelector(`.react-flow__node[data-id="${variableId}"]`);
}

// Reproduces the exact release gesture React Flow performs when a connection
// drag ends on empty canvas: mousedown on the source handle (this @xyflow
// version starts connections on mousedown/touchstart, not pointerdown), a
// move past the connection drag threshold, mouseup on the document (empty
// space), and then the browser's follow-up click on the pane. The pane click
// is the regression trigger — React Flow's Pane deliberately lets it through
// after a connection drag (its guard only checks connectionInProgress, which
// cancelConnection has already reset), so the onPaneClick that follows runs
// in the same gesture that onConnectEnd just used to open the drop menu.
// Returns after awaiting the deferred node measurement so the canvas is
// actually connectable.
async function dragConnectionToEmptyCanvasAndRelease(container, sourceId) {
  await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  const handle = canvasNode(container, sourceId).querySelector('.react-flow__handle');
  const pane = container.querySelector('.react-flow__pane');
  expect(handle).toBeTruthy();
  expect(pane).toBeTruthy();
  fireEvent.mouseDown(handle, { clientX: 100, clientY: 100, button: 0 });
  fireEvent.mouseMove(document, { clientX: 320, clientY: 210, button: 0 }); // past the 1px drag threshold
  fireEvent.mouseUp(document, { clientX: 320, clientY: 210, button: 0 });
  fireEvent.click(pane, { clientX: 320, clientY: 210 });
}

describe('drag-to-create (VisualDesigner)', () => {
  test('dropping a connection on empty canvas opens the "Add …" menu and it survives the follow-up pane click', async () => {
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={baseModel()} onChange={onChange} />);
    await dragConnectionToEmptyCanvasAndRelease(container, 's1');
    // The inferred destination for a stock drag is a flow; all five kinds
    // are offered. Regression: a pane click fired right after the release
    // used to clear pendingConnectDrop before this menu ever showed.
    expect(screen.getByText('Add Flow')).toBeTruthy();
    expect(screen.getByText('Add Stock')).toBeTruthy();
    expect(screen.getByText('Add Auxiliary')).toBeTruthy();
    expect(screen.getByText('Add Constant')).toBeTruthy();
    expect(screen.getByText('Add Table Function')).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  test('selecting "Add Flow" from the menu creates a wired flow at the drop point in one change', async () => {
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={baseModel()} onChange={onChange} />);
    await dragConnectionToEmptyCanvasAndRelease(container, 's1');
    fireEvent.click(screen.getByText('Add Flow'));
    expect(onChange).toHaveBeenCalledTimes(1);
    const updated = onChange.mock.calls[0][0];
    expect(updated.flows).toHaveLength(1);
    expect(updated.flows[0].sourceStockId).toBe('s1');
  });

  test('read-only mode never offers drag-to-create', async () => {
    const { container } = render(<VisualDesigner model={baseModel()} onChange={() => {}} readOnly />);
    await dragConnectionToEmptyCanvasAndRelease(container, 's1');
    expect(screen.queryByText('Add Flow')).toBeNull();
  });

  // Regression: onConnectEnd captured fromHandleId but not fromHandle.type,
  // so createNodeFromDrop always called buildDropConnectModel with the
  // default handleType ('source') — a drag released from a flow's TARGET
  // handle (left/top, the flow's DOM-first handle, matching the shared
  // helper's default pick) got wired backwards as destStockId even though
  // the gesture visually aimed the pipe INTO the flow.
  test('dropping from a flow\'s TARGET handle wires the new stock as the flow\'s source', async () => {
    const onChange = vi.fn();
    const model = {
      stocks: [], flows: [{ id: 'f1', name: 'Inflow', equation: '1' }],
      auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [],
      graph: { nodes: {}, edges: [] },
      experimentDefaults: {},
    };
    const { container } = render(<VisualDesigner model={model} onChange={onChange} />);
    await dragConnectionToEmptyCanvasAndRelease(container, 'f1');
    fireEvent.click(screen.getByText('Add Stock'));
    expect(onChange).toHaveBeenCalledTimes(1);
    const updated = onChange.mock.calls[0][0];
    expect(updated.stocks).toHaveLength(1);
    expect(updated.flows[0].sourceStockId).toBe(updated.stocks[0].id);
    expect(updated.flows[0].destStockId).toBeUndefined();
  });
});
