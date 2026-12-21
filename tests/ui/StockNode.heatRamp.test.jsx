import { describe, test, expect, beforeAll, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';
import { PALETTES } from '../../src/ui/shared/ThemeContext.jsx';
import { lerpColor } from '../../src/ui/shared/tokens.js';

// Regression (UX-31/CR-41): StockNode.jsx's replay "heat" border used to be
// a hard-coded ['#ff4444', ..., '#44bb44', ...] red/green ramp, unthemed
// and the classic protanopia/deuteranopia clash pair. It's now a two-stop
// lerp between the theme's `accent` (calm — value sits mid-range) and
// `heatHigh` (hot — value sits at either extreme).
//
// No ReactFlowProvider wrapper needed — VisualDesigner sets that up
// internally, same pattern VisualDesignerSubModels.test.jsx's own headline
// sparkline tests use (StockNode, unlike an edge, doesn't need
// useInternalNode/ResizeObserver-driven measurement to render its own JSX).

beforeAll(() => {
  window.matchMedia = query => ({
    matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  });
});
afterEach(cleanup);

function model() {
  return {
    stocks: [{ id: 's1', name: 'reservoir', units: '', initialEquation: '0' }],
    flows: [], auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [],
    graph: { nodes: { s1: { x: 0, y: 0 } } },
    experimentDefaults: {},
  };
}

// s1's series spans [0, 100] across the whole run — globalRange (min/max
// used for tank fill, distinct from the rolling scrubHistory window) reads
// from the full series, not just the scrubbed index.
const simulationResult = { timeAxis: [0, 1, 2], timeSeries: { s1: [0, 50, 100] } };

function renderAtIndex(scrubIndex) {
  const { container } = render(
    <VisualDesigner model={model()} onChange={() => {}} readOnly simulationResult={simulationResult} scrubIndex={scrubIndex} />,
  );
  return container.querySelector('.react-flow__node[data-id="s1"] > div');
}

describe('StockNode replay heat border (UX-31/CR-41)', () => {
  const C = PALETTES.dark; // useTheme()'s fallback outside a ThemeProvider

  test('scrubbed value at the middle of the run range renders the calm (accent) border', () => {
    const node = renderAtIndex(1); // s1 = 50, mid of [0, 100]
    const expected = lerpColor(C.accent, C.heatHigh, 0);
    expect(node.style.border).toContain(expected);
  });

  test('scrubbed value at the low extreme renders the hot (heatHigh) border', () => {
    const node = renderAtIndex(0); // s1 = 0, the range minimum
    const expected = lerpColor(C.accent, C.heatHigh, 1);
    expect(node.style.border).toContain(expected);
  });

  test('scrubbed value at the high extreme renders the hot (heatHigh) border too — symmetric ramp', () => {
    const node = renderAtIndex(2); // s1 = 100, the range maximum
    const expected = lerpColor(C.accent, C.heatHigh, 1);
    expect(node.style.border).toContain(expected);
  });

  test('no scrub data at all falls back to the plain sdStock border, not a heat color', () => {
    const { container } = render(<VisualDesigner model={model()} onChange={() => {}} />);
    const node = container.querySelector('.react-flow__node[data-id="s1"] > div');
    // Unselected → `${d.sdStock.border}60` (alpha suffix); jsdom's CSSOM
    // normalizes that 8-digit hex to an rgba() string when read back, so
    // compare the parsed RGB components rather than the literal hex.
    const [r, g, b] = [parseInt(C.sdStock.border.slice(1, 3), 16), parseInt(C.sdStock.border.slice(3, 5), 16), parseInt(C.sdStock.border.slice(5, 7), 16)];
    expect(node.style.border).toContain(`rgba(${r}, ${g}, ${b}`);
  });
});
