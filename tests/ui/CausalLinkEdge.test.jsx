import { describe, test, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';

// CausalLinkEdge.jsx never actually mounts a `.react-flow__edge` DOM node
// under this repo's jsdom test setup — VisualDesignerLaneLayout.test.jsx's
// own comment documents why: jsdom has no layout engine, so ResizeObserver
// never fires, React Flow's node registration never completes, and both
// edge components early-return null on `!sourceNode || !targetNode`. So,
// same as that file's approach for the pure edgeCrossesLane predicate, this
// tests CausalLinkEdge in isolation — mocking @xyflow/react's
// useInternalNode (bypassing the ResizeObserver dependency) and
// EdgeLabelPortal (a portal that needs a live ReactFlow store to find its
// target) down to a plain children pass-through.
vi.mock('@xyflow/react', () => ({
  useInternalNode: id => ({
    id,
    type: id === 'n1' ? 'stock' : 'auxiliary',
    measured: { width: 80, height: 50 },
    internals: { positionAbsolute: { x: id === 'n1' ? 0 : 200, y: 0 } },
    data: {},
  }),
}));
vi.mock('../../src/ui/visual-designer/edges/EdgeLabelPortal.jsx', () => ({ default: ({ children }) => children }));

const { default: CausalLinkEdge } = await import('../../src/ui/visual-designer/edges/CausalLinkEdge.jsx');

afterEach(cleanup);

function renderEdge(dataOverrides = {}) {
  const onTogglePolarity = vi.fn();
  const result = render(
    <CausalLinkEdge
      id="cl1" source="n1" target="n2"
      data={{ polarity: '+', onTogglePolarity, ...dataOverrides }}
    />,
  );
  return { onTogglePolarity, container: result.container };
}

// Regression (UX-28): the polarity badge used to be a plain clickable `div`
// — no role, no tabIndex, no key handler — so a keyboard-only or switch
// user could neither see nor change causal-link polarity, core model
// semantics.
describe('CausalLinkEdge — polarity badge is keyboard-operable (UX-28)', () => {
  test('unselected loop links keep their path but omit the portalled polarity badge', () => {
    const { container } = renderEdge({ hidePolarity: true });
    expect(container.querySelector('.react-flow__edge-path')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Causal link polarity/ })).toBeNull();
  });
  test('badge exposes role=button, is tab-reachable, and names its current polarity', () => {
    renderEdge();
    const badge = screen.getByRole('button', { name: 'Causal link polarity +' });
    expect(badge.tabIndex).toBe(0);
  });

  test('Enter toggles polarity, same as a click', () => {
    const { onTogglePolarity } = renderEdge();
    fireEvent.keyDown(screen.getByRole('button', { name: /Causal link polarity/ }), { key: 'Enter' });
    expect(onTogglePolarity).toHaveBeenCalledWith('cl1', '-');
  });

  test('Space toggles polarity, same as a click', () => {
    const { onTogglePolarity } = renderEdge();
    fireEvent.keyDown(screen.getByRole('button', { name: /Causal link polarity/ }), { key: ' ' });
    expect(onTogglePolarity).toHaveBeenCalledWith('cl1', '-');
  });

  test('an unrelated key does not toggle polarity', () => {
    const { onTogglePolarity } = renderEdge();
    fireEvent.keyDown(screen.getByRole('button', { name: /Causal link polarity/ }), { key: 'Tab' });
    expect(onTogglePolarity).not.toHaveBeenCalled();
  });

  test('toggling from "-" goes to "?" (cycle is ? then + then -)', () => {
    const { onTogglePolarity } = renderEdge({ polarity: '-' });
    fireEvent.click(screen.getByRole('button', { name: 'Causal link polarity -' }));
    expect(onTogglePolarity).toHaveBeenCalledWith('cl1', '?');
  });

  test('toggling from "?" goes to "+"', () => {
    const { onTogglePolarity } = renderEdge({ polarity: '?' });
    fireEvent.click(screen.getByRole('button', { name: 'Causal link polarity ?' }));
    expect(onTogglePolarity).toHaveBeenCalledWith('cl1', '+');
  });

  test('a toggle flashes a transient "Polarity → −" confirmation, which clears itself', () => {
    vi.useFakeTimers();
    try {
      renderEdge();
      fireEvent.click(screen.getByRole('button', { name: /Causal link polarity/ }));
      expect(screen.getByRole('status').textContent).toBe('Polarity → −');
      act(() => { vi.advanceTimersByTime(2000); });
      expect(screen.queryByRole('status')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

// 2G4 (ADR-031/UX-04): delay attribute (InspectorPanel, already editable)
// was previously invisible on canvas -- pure rendering addition.
describe('CausalLinkEdge — delay marks (UX-04)', () => {
  test('delay "none" (the default) renders no hash marks', () => {
    const { container } = renderEdge();
    expect(container.querySelectorAll('line').length).toBe(0);
  });

  test('delay "short" renders one hash-mark pair (2 lines), titled "Short delay"', () => {
    const { container } = renderEdge({ delay: 'short' });
    expect(container.querySelectorAll('line').length).toBe(2);
    expect(container.textContent).toContain('Short delay');
  });

  test('delay "long" renders two hash-mark pairs (4 lines), titled "Long delay"', () => {
    const { container } = renderEdge({ delay: 'long' });
    expect(container.querySelectorAll('line').length).toBe(4);
    expect(container.textContent).toContain('Long delay');
  });
});

// Reported bug: causal-link arrowheads looked missing in Design. React
// Flow's marker has its tip at the path's endpoint and its body trailing
// back from it, so an endpoint pulled INSIDE the target node's boundary
// (pullBackFromCenter's old direction) buried the arrowhead under the
// node's own fill, which is painted above the edges. The endpoint must sit
// outside the target's boundary so the whole arrowhead is visible.
describe('CausalLinkEdge — arrowhead clears the target node', () => {
  test('the path ends outside the target node boundary, not inside it', () => {
    const { container } = renderEdge();
    const d = container.querySelector('.react-flow__edge-path').getAttribute('d');
    const end = d.match(/\s(-?[\d.]+),(-?[\d.]+)$/);
    const tx = parseFloat(end[1]), ty = parseFloat(end[2]);
    // Mocked target n2: auxiliary, measured 80x50 at x=200,y=0 → circle/ellipse
    // centre (240, 25), radii (40, 25).
    const ellipseValue = ((tx - 240) / 40) ** 2 + ((ty - 25) / 25) ** 2;
    expect(ellipseValue).toBeGreaterThan(1);
  });
});

describe('CausalLinkEdge — replay loop-in-charge dots', () => {
  test('no dots normally', () => {
    const { container } = renderEdge();
    expect(container.querySelector('[data-testid="loop-pulse-dots"]')).toBeNull();
  });
  test('dots along the link, in the loop colour, when it is on the loop in charge', () => {
    const { container } = renderEdge({ loopPulseSpeed: 40, loopPulseColor: '#ff0000', loopPulsePlaying: true });
    const dots = container.querySelector('[data-testid="loop-pulse-dots"]');
    expect(dots).toBeTruthy();
    expect(dots.getAttribute('stroke')).toBe('#ff0000');
    expect(dots.getAttribute('d')).toBe(container.querySelector('path.react-flow__edge-path').getAttribute('d'));
  });
});
