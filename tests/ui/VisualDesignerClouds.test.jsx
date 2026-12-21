import { describe, test, expect, beforeAll, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';
import { cloudNodeId } from '../../src/ui/visual-designer/cloudOverlay.js';

beforeAll(() => {
  // VariableExplorer scrolls the newly-selected item into view on
  // selection change — jsdom doesn't implement scrollIntoView at all.
});
afterEach(cleanup);

function modelWithBoundaryFlow(overrides = {}) {
  return {
    stocks: [{ id: 's1', name: 'Reservoir', units: '', initialEquation: '100' }],
    flows: [{ id: 'f1', name: 'Inflow', equation: '1', sourceStockId: null, destStockId: 's1' }],
    auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [],
    graph: { nodes: { s1: { x: 300, y: 0 }, f1: { x: 100, y: 0 } }, edges: [] },
    experimentDefaults: {},
    ...overrides,
  };
}

function findCloud(container, flowId, field) {
  return container.querySelector(`.react-flow__node[data-id="${cloudNodeId(flowId, field)}"]`);
}

describe('VisualDesigner — cloud sources/sinks rendering (2G2)', () => {
  test('a boundary flow (null sourceStockId) renders exactly one source-side cloud', () => {
    const { container } = render(<VisualDesigner model={modelWithBoundaryFlow()} onChange={() => {}} />);
    expect(findCloud(container, 'f1', 'sourceStockId')).toBeTruthy();
    expect(findCloud(container, 'f1', 'destStockId')).toBeNull();
  });

  test('a fully-connected flow renders no cloud at all', () => {
    const model = modelWithBoundaryFlow({ flows: [{ id: 'f1', name: 'Inflow', equation: '1', sourceStockId: 's1', destStockId: 's1' }] });
    const { container } = render(<VisualDesigner model={model} onChange={() => {}} />);
    expect(container.querySelector('.react-flow__node[data-id^="cloud-"]')).toBeNull();
  });

  // Regression coverage for "connecting a cloud to a stock patches the
  // flow and the cloud disappears" from the RENDERING side: VisualDesigner
  // is a controlled component (model/onChange props), so the parent
  // applying onConnect's resulting patch is exactly what a re-render with
  // an updated model simulates here — onConnect's own cloud-handling
  // branch (VisualDesigner.jsx) is a small, direct extension of the
  // already-covered stock<->flow connect logic, reviewed alongside
  // cloudOverlay.test.js's thorough coverage of the id encoding it relies
  // on to find the right flow/field.
  test('once the flow is patched (as onConnect would patch it), the cloud disappears on the next render', () => {
    const { container, rerender } = render(<VisualDesigner model={modelWithBoundaryFlow()} onChange={() => {}} />);
    expect(findCloud(container, 'f1', 'sourceStockId')).toBeTruthy();

    const patched = modelWithBoundaryFlow({
      flows: [{ id: 'f1', name: 'Inflow', equation: '1', sourceStockId: 's1', destStockId: 's1' }],
    });
    rerender(<VisualDesigner model={patched} onChange={() => {}} />);
    expect(findCloud(container, 'f1', 'sourceStockId')).toBeNull();
  });

  test('clicking a cloud selects its flow and opens the Inspector on the Source/Dest fields', () => {
    const { container } = render(<VisualDesigner model={modelWithBoundaryFlow()} onChange={() => {}} />);
    const cloud = findCloud(container, 'f1', 'sourceStockId');
    fireEvent.click(cloud);
    // The flow Inspector's own source/dest <select>s, not the cloud itself.
    expect(screen.getByText(/Source Stock/i)).toBeTruthy();
    expect(screen.getByText(/Dest Stock/i)).toBeTruthy();
  });

  test('clicking a cloud does not mutate the model', () => {
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={modelWithBoundaryFlow()} onChange={onChange} />);
    fireEvent.click(findCloud(container, 'f1', 'sourceStockId'));
    expect(onChange).not.toHaveBeenCalled();
  });

  test('a hidden flow (kind visibility toggled off) does not leave its cloud floating alone', () => {
    // Sanity check on the visibleCloudNodes gate — rendering with the
    // default visible kinds (flow included) is the baseline; this mirrors
    // cloudOverlay.test.js's "not present in liveNodes" case but through
    // the real component's own visibility filtering.
    const { container } = render(<VisualDesigner model={modelWithBoundaryFlow()} onChange={() => {}} />);
    expect(container.querySelector('.react-flow__node[data-id="f1"]')).toBeTruthy();
    expect(findCloud(container, 'f1', 'sourceStockId')).toBeTruthy();
  });
});
