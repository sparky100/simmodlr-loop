import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';

beforeAll(() => {
  // Desktop width — the collapsible inspector sidebar only exists off-mobile.
  window.matchMedia = query => ({
    matches: false,
    media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  });
  // jsdom doesn't implement scrollIntoView; VariableExplorer calls it to
  // scroll the just-selected row into view.
});
afterEach(cleanup);

const model = {
  stocks: [{ id: 's1', name: 'Amount 1', initialEquation: '0' }],
  flows: [], auxiliaries: [], constants: [], tableFunctions: [],
  annotations: [], causalLinks: [], graph: { nodes: { s1: { x: 100, y: 100 } }, edges: {} },
  experimentDefaults: {},
};

// Step 3 (design-panel-consolidation sprint) replaced "selecting a node
// always re-expands the inspector" with "collapsing folds the panel into a
// ~44px rail that a selection updates but never forces open again" — see
// VisualDesigner.jsx's select() and RightPanelRail.jsx's own header
// comments for the rationale.
describe('Right panel collapse-to-rail', () => {
  test('open by default, collapsing folds it into a rail', () => {
    const onChange = vi.fn();
    render(<VisualDesigner model={model} onChange={onChange} />);

    const collapseToggle = screen.getByLabelText('Collapse panel');
    expect(collapseToggle.getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(collapseToggle);
    const expandToggle = screen.getByLabelText('Expand panel');
    expect(expandToggle.getAttribute('aria-expanded')).toBe('false');
    // Rail's own scope icons replace the tab row while collapsed.
    expect(screen.getByRole('button', { name: /^Model/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Variable' })).toBeTruthy();
  });

  test('selecting a node while collapsed updates the rail but does not expand it', () => {
    const onChange = vi.fn();
    render(<VisualDesigner model={model} onChange={onChange} />);

    fireEvent.click(screen.getByLabelText('Collapse panel'));
    fireEvent.click(screen.getByLabelText('Open Amount 1 details'));

    // Still collapsed — no "Collapse panel" toggle, still an "Expand panel" rail.
    expect(screen.queryByLabelText('Collapse panel')).toBeNull();
    expect(screen.getByLabelText('Expand panel').getAttribute('aria-expanded')).toBe('false');
    // But the Variable rail icon now reflects the selection.
    expect(screen.getByRole('button', { name: 'Variable: Amount 1' })).toBeTruthy();
  });

  test('clicking the rail\'s Variable icon expands straight into Variable scope', () => {
    const onChange = vi.fn();
    render(<VisualDesigner model={model} onChange={onChange} />);

    fireEvent.click(screen.getByLabelText('Open Amount 1 details')); // select while open -> scope becomes 'variable'
    fireEvent.click(screen.getByLabelText('Collapse panel'));
    fireEvent.click(screen.getByRole('button', { name: 'Variable: Amount 1' }));

    const panelToggle = screen.getByLabelText('Collapse panel');
    expect(panelToggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('tab', { name: 'Variable' }).getAttribute('aria-selected')).toBe('true');
  });

  test('clicking the rail\'s Model icon expands straight into Model scope', () => {
    const onChange = vi.fn();
    render(<VisualDesigner model={model} onChange={onChange} />);

    fireEvent.click(screen.getByLabelText('Open Amount 1 details')); // leaves scope on 'variable'
    fireEvent.click(screen.getByLabelText('Collapse panel'));
    fireEvent.click(screen.getByRole('button', { name: /^Model/ }));

    expect(screen.getByLabelText('Collapse panel').getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('tab', { name: 'Model' }).getAttribute('aria-selected')).toBe('true');
  });
});
