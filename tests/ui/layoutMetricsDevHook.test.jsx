import { describe, test, expect, beforeAll, afterEach, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';

// window.__loopLayoutMetrics — the dev-only console hook from Ticket 1 of
// the Loop Canvas Layout series (docs/decisions/ADR-025). No in-app UI to
// exercise, so this is the whole test surface for it.
afterEach(cleanup);

const model = {
  stocks: [{ id: 's1', name: 'Stock' }],
  flows: [{ id: 'f1', name: 'Flow', sourceStockId: 's1', destStockId: null }],
  auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [],
  graph: { nodes: { s1: { x: 0, y: 0 }, f1: { x: 200, y: 0 } } },
  experimentDefaults: {},
};

describe('window.__loopLayoutMetrics', () => {
  test('is installed while VisualDesigner is mounted (Vitest runs with import.meta.env.DEV true)', () => {
    render(<VisualDesigner model={model} onChange={() => {}} />);
    expect(typeof window.__loopLayoutMetrics).toBe('function');
  });

  test('defaults to the currently open model\'s persisted graph.nodes', () => {
    render(<VisualDesigner model={model} onChange={() => {}} />);
    const metrics = window.__loopLayoutMetrics();
    expect(metrics.nodeCount).toBe(2);
    expect(metrics.edgeCount).toBe(1); // the one stock->flow pipe
  });

  test('accepts a different model object, e.g. one pulled from devtools, without touching the open one', () => {
    render(<VisualDesigner model={model} onChange={() => {}} />);
    const other = {
      stocks: [{ id: 'x1' }, { id: 'x2' }], flows: [], auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [],
      graph: { nodes: { x1: { x: 0, y: 0 }, x2: { x: 500, y: 0 } } },
    };
    expect(window.__loopLayoutMetrics(other).nodeCount).toBe(2);
    expect(window.__loopLayoutMetrics().nodeCount).toBe(2); // still the mounted model, unaffected
  });

  test('is removed on unmount, not left dangling on window', () => {
    const { unmount } = render(<VisualDesigner model={model} onChange={() => {}} />);
    expect(typeof window.__loopLayoutMetrics).toBe('function');
    unmount();
    expect(window.__loopLayoutMetrics).toBeUndefined();
  });

  test('is skipped entirely when import.meta.env.DEV is false (production build)', () => {
    vi.stubEnv('DEV', false);
    render(<VisualDesigner model={model} onChange={() => {}} />);
    expect(window.__loopLayoutMetrics).toBeUndefined();
    vi.unstubAllEnvs();
  });
});
