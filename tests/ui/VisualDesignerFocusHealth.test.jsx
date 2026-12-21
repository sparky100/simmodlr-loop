import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';

// Step 5 (design-panel-consolidation sprint): the model-health banner's
// "review in Model panel" link (ModelDetail.jsx) bumps a `focusHealth`
// counter after switching to this tab — VisualDesigner reads it to expand
// the panel, switch to Model scope, and (via ModelTab.jsx) open+scroll to
// Health.

beforeAll(() => {
  window.matchMedia = query => ({
    matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  });
  // jsdom doesn't implement scrollIntoView — VariableExplorer's own
  // selected-row-scroll effect calls it unconditionally, so every test
  // needs a stub, not just the ones asserting on ModelTab's own call.
});
afterEach(cleanup);

// A stock with no inflow/outflow is exactly the kind of thing
// ModelHealthPanel flags — gives Health something to show.
const model = {
  stocks: [{ id: 's1', name: 'Amount 1', initialEquation: '0' }],
  flows: [], auxiliaries: [], constants: [], tableFunctions: [],
  annotations: [], causalLinks: [], graph: { nodes: { s1: { x: 100, y: 100 } }, edges: {} },
  experimentDefaults: {},
};

describe('focusHealth (model-health banner → Model tab Health section)', () => {
  test('0 (the initial/never-fired value) does nothing on mount', () => {
    render(<VisualDesigner model={model} onChange={() => {}} focusHealth={0} />);
    // Panel is open by default anyway (Step 3 default) and already on Model scope.
    expect(screen.getByRole('tab', { name: 'Model' }).getAttribute('aria-selected')).toBe('true');
  });

  test('a change expands the panel (from collapsed) and switches to Model scope', () => {
    const { rerender } = render(<VisualDesigner model={model} onChange={() => {}} focusHealth={0} />);
    fireEvent.click(screen.getByLabelText('Collapse panel'));
    expect(screen.getByLabelText('Expand panel')).toBeTruthy(); // now a rail

    rerender(<VisualDesigner model={model} onChange={() => {}} focusHealth={1} />);
    expect(screen.getByLabelText('Collapse panel')).toBeTruthy(); // expanded again
    expect(screen.getByRole('tab', { name: 'Model' }).getAttribute('aria-selected')).toBe('true');
  });

  test('switches from Variable scope back to Model', () => {
    const { rerender } = render(<VisualDesigner model={model} onChange={() => {}} focusHealth={0} />);
    fireEvent.click(screen.getByLabelText('Open Amount 1 details'));
    expect(screen.getByRole('tab', { name: 'Variable' }).getAttribute('aria-selected')).toBe('true');

    rerender(<VisualDesigner model={model} onChange={() => {}} focusHealth={1} />);
    expect(screen.getByRole('tab', { name: 'Model' }).getAttribute('aria-selected')).toBe('true');
  });

  test('forces the Health section open and scrolls it into view, even if the user had collapsed it', () => {
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView');
    const { rerender } = render(<VisualDesigner model={model} onChange={() => {}} focusHealth={0} />);
    fireEvent.click(screen.getByLabelText('Collapse Health'));
    expect(screen.queryByText('Units: 1 warning')).toBeNull();

    rerender(<VisualDesigner model={model} onChange={() => {}} focusHealth={1} />);
    expect(screen.getByText('Units: 1 warning')).toBeTruthy();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  test('a second click (token increments again) re-fires even though the panel is already showing Health', () => {
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView');
    const { rerender } = render(<VisualDesigner model={model} onChange={() => {}} focusHealth={1} />);
    const callsAfterFirst = spy.mock.calls.length;
    expect(callsAfterFirst).toBeGreaterThan(0);
    rerender(<VisualDesigner model={model} onChange={() => {}} focusHealth={2} />);
    expect(spy.mock.calls.length).toBeGreaterThan(callsAfterFirst);
    spy.mockRestore();
  });
});
