import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';

beforeAll(() => {
  // jsdom doesn't implement scrollIntoView — VariableExplorer calls it when
  // the selection changes to bring the newly-selected row into view.
});
afterEach(() => {
  cleanup();
  window.matchMedia = originalMatchMedia;
  try { localStorage.clear(); } catch { /* ignore */ }
});

const originalMatchMedia = window.matchMedia;
function setMobile(isMobile) {
  window.matchMedia = query => ({
    matches: query.includes('max-width') ? isMobile : false,
    media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  });
}

// jsdom has no PointerEvent constructor — dispatch a native MouseEvent with
// the pointer event's type instead, same helper TableTab.test.jsx uses.
function firePointer(el, type, init) {
  fireEvent(el, new window.MouseEvent(type, { bubbles: true, cancelable: true, composed: true, ...init }));
}

const model = {
  stocks: [{ id: 's1', name: 'reservoir', units: '', initialEquation: '100' }],
  flows: [{ id: 'f1', name: 'outflow', units: '', equation: 'reservoir * rate', sourceStockId: 's1', destStockId: null, biflow: false }],
  auxiliaries: [{ id: 'a1', name: 'rate', units: '', equation: '0.1' }],
  constants: [], tableFunctions: [], causalLinks: [],
  graph: { nodes: {}, edges: [] },
  experimentDefaults: {},
};

describe('Variable Explorer resize handle', () => {
  test('is keyboard-focusable with separator semantics', () => {
    setMobile(false);
    render(<VisualDesigner model={model} onChange={() => {}} />);
    const handle = screen.getByRole('separator', { name: /explorer/i });
    expect(handle.tabIndex).toBe(0);
    expect(handle.getAttribute('aria-orientation')).toBe('vertical');
  });

  test('ArrowRight grows the panel, ArrowLeft shrinks it (keyboard resize)', () => {
    setMobile(false);
    render(<VisualDesigner model={model} onChange={() => {}} />);
    const handle = screen.getByRole('separator', { name: /explorer/i });
    const before = parseInt(handle.parentElement.style.width, 10);
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(parseInt(handle.parentElement.style.width, 10)).toBe(before + 20);
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    expect(parseInt(handle.parentElement.style.width, 10)).toBe(before - 20);
  });

  test('dragging the handle (pointer events) resizes the panel', () => {
    setMobile(false);
    render(<VisualDesigner model={model} onChange={() => {}} />);
    const handle = screen.getByRole('separator', { name: /explorer/i });
    const before = parseInt(handle.parentElement.style.width, 10);
    firePointer(handle, 'pointerdown', { clientX: 100 });
    firePointer(handle, 'pointermove', { clientX: 160 });
    expect(parseInt(handle.parentElement.style.width, 10)).toBe(before + 60);
    firePointer(handle, 'pointerup', { clientX: 160 });
  });

  test('resize listeners removed on unmount are the exact same ones that were added, even after a re-render (regression)', () => {
    // Same regression class as TableTab.jsx's column resize: a plain
    // (non-memoized) resize handler is a new function every render, so the
    // mount-time cleanup effect would only ever know about the FIRST
    // render's version, leaking a live window listener if the component
    // unmounts mid-drag after any re-render.
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    setMobile(false);
    const { unmount, rerender } = render(<VisualDesigner model={model} onChange={() => {}} />);
    const handle = screen.getByRole('separator', { name: /explorer/i });

    rerender(<VisualDesigner model={model} onChange={() => {}} />); // re-render before the drag starts
    firePointer(handle, 'pointerdown', { clientX: 100 }); // registers window listeners

    const addedMove = addSpy.mock.calls.find(c => c[0] === 'pointermove')?.[1];
    expect(addedMove).toBeTruthy();

    unmount(); // mid-drag unmount

    const removedMove = removeSpy.mock.calls.filter(c => c[0] === 'pointermove').map(c => c[1]);
    expect(removedMove).toContain(addedMove);

    addSpy.mockRestore();
    removeSpy.mockRestore();
  });

  test('is not rendered on mobile (drag would intercept touch scrolls)', () => {
    setMobile(true);
    render(<VisualDesigner model={model} onChange={() => {}} />);
    expect(screen.queryByRole('separator', { name: /explorer/i })).toBeNull();
  });
});

describe('Inspector resize handle', () => {
  function selectNodeAndGetHandle() {
    fireEvent.click(screen.getByRole('button', { name: 'Open reservoir details' }));
    return screen.getByRole('separator', { name: /inspector/i });
  }

  test('is keyboard-focusable with separator semantics', () => {
    setMobile(false);
    render(<VisualDesigner model={model} onChange={() => {}} />);
    const handle = selectNodeAndGetHandle();
    expect(handle.tabIndex).toBe(0);
    expect(handle.getAttribute('aria-orientation')).toBe('vertical');
  });

  test('ArrowLeft grows the panel (docked right, so growing is leftward), ArrowRight shrinks it', () => {
    setMobile(false);
    render(<VisualDesigner model={model} onChange={() => {}} />);
    const handle = selectNodeAndGetHandle();
    const before = parseInt(handle.parentElement.style.width, 10);
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    expect(parseInt(handle.parentElement.style.width, 10)).toBe(before + 20);
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(parseInt(handle.parentElement.style.width, 10)).toBe(before - 20);
  });

  test('dragging the handle (pointer events) resizes the panel', () => {
    setMobile(false);
    render(<VisualDesigner model={model} onChange={() => {}} />);
    const handle = selectNodeAndGetHandle();
    const before = parseInt(handle.parentElement.style.width, 10);
    firePointer(handle, 'pointerdown', { clientX: 200 });
    firePointer(handle, 'pointermove', { clientX: 140 }); // moving LEFT grows it (handle is on the left edge)
    expect(parseInt(handle.parentElement.style.width, 10)).toBe(before + 60);
    firePointer(handle, 'pointerup', { clientX: 140 });
  });
});
