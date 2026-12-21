import { describe, test, expect, beforeAll, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';
import { EXPLORER_CONTROLS_CLEARANCE } from '../../src/ui/visual-designer/VariableExplorer.jsx';
afterEach(() => { cleanup(); localStorage.clear(); });

function setMobile(isMobile) {
  window.matchMedia = query => ({
    matches: query.includes('max-width') ? isMobile : false,
    media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  });
}

const model = {
  stocks: [{ id: 's1', name: 'reservoir', units: '', initialEquation: '100' }],
  flows: [{ id: 'f1', name: 'outflow', units: '', equation: 'reservoir * rate', sourceStockId: 's1', destStockId: null, biflow: false }],
  auxiliaries: [{ id: 'a1', name: 'rate', units: '', equation: '0.1' }],
  constants: [], tableFunctions: [], causalLinks: [{ id: 'cl1', fromId: 'a1', toId: 'f1', polarity: '+' }],
  graph: { nodes: {}, edges: [] },
  experimentDefaults: {},
};

// Regression: on a phone the canvas toolbar (S+F / Sub-models / Causal links /
// Loop labels) wrapped into a row as wide as the whole canvas, anchored only at
// `right: 12px`, so it sat on top of the Variable Explorer's collapsed ">>"
// button (left: 12px) and swallowed every tap on it. jsdom has no layout, so
// this pins the CSS contract that prevents the overlap instead of hit-testing.
describe('Design canvas on mobile: toolbar must not cover the Variable Explorer button', () => {
  test('the toolbar container stops short of the explorer button (left: 68px = 12px offset + 44px button + 12px gap)', () => {
    setMobile(true);
    const { getByTestId } = render(<VisualDesigner model={model} />);
    expect(getByTestId('canvas-toolbar-container').style.left).toBe('68px');
  });

  test('on desktop the toolbar container is unchanged (right-anchored only)', () => {
    setMobile(false);
    const { getByTestId } = render(<VisualDesigner model={model} />);
    expect(getByTestId('canvas-toolbar-container').style.left).toBe('');
  });

  test('the expanded explorer sits above the toolbar so its Collapse button stays tappable', () => {
    setMobile(true);
    const { getByTitle, getByTestId } = render(<VisualDesigner model={model} />);
    fireEvent.click(getByTitle('Expand Variable Explorer'));
    const panel = getByTitle('Collapse').closest('div[style*="position: absolute"]');
    expect(Number(panel.style.zIndex)).toBeGreaterThan(Number(getByTestId('canvas-toolbar-container').style.zIndex));
  });
});

// A long variable list used to run the explorer to the bottom of the canvas,
// over React Flow's zoom/fit controls in the bottom-left corner.
describe('Design canvas on desktop: the Variable Explorer leaves the zoom controls clear', () => {
  test('the expanded explorer stops above the bottom-left controls', () => {
    setMobile(false);
    const { getByTitle, container } = render(<VisualDesigner model={model} />);
    if (!container.querySelector('[title="Collapse"]')) fireEvent.click(getByTitle('Expand Variable Explorer'));
    const panel = getByTitle('Collapse').closest('div[style*="position: absolute"]');
    expect(panel.style.maxHeight).toBe(`calc(100% - ${EXPLORER_CONTROLS_CLEARANCE}px)`);
    expect(EXPLORER_CONTROLS_CLEARANCE).toBeGreaterThanOrEqual(12 + 4 * 26 + 15);
    expect(container.querySelector('.react-flow__controls')).toBeTruthy();
  });
});
