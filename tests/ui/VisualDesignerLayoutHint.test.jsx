import { test, expect, beforeAll, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';
afterEach(() => { cleanup(); localStorage.clear(); });

function overlappingModel(extra = {}) {
  return {
    id: 'layout-hint-test',
    stocks: [
      { id: 'a', name: 'A', initialEquation: '1' },
      { id: 'b', name: 'B', initialEquation: '1' },
      { id: 'c', name: 'C', initialEquation: '1' },
    ],
    flows: [], auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [], subModels: [],
    graph: { nodes: { a: { x: 0, y: 0 }, b: { x: 50, y: 0 }, c: { x: 600, y: 500 } }, ...extra },
    experimentDefaults: {},
  };
}

test('layout hint previews first and Cancel or Escape writes nothing', () => {
  const onChange = vi.fn();
  render(<VisualDesigner model={overlappingModel()} onChange={onChange} />);
  const note = screen.getByRole('note', { name: 'Layout quality' });
  expect(note.textContent).toContain('1 pair overlaps');
  fireEvent.click(screen.getByRole('button', { name: 'Preview tidy' }));
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.getByTestId('tidy-preview-bar')).toBeTruthy();
  expect(screen.queryByRole('note', { name: 'Layout quality' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByTestId('tidy-preview-bar')).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.getByRole('note', { name: 'Layout quality' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Preview tidy' }));
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.queryByTestId('tidy-preview-bar')).toBeNull();
  expect(onChange).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Preview tidy' }));
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('tidy-preview-bar')).toBeNull();
});

test('dismissing the hint is remembered', () => {
  const first = render(<VisualDesigner model={overlappingModel()} onChange={vi.fn()} />);
  expect(screen.getByRole('note', { name: 'Layout quality' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss layout hint' }));
  expect(screen.queryByRole('note', { name: 'Layout quality' })).toBeNull();
  expect(localStorage.getItem('sd.hint.layoutQuality')).toBe('1');
  first.unmount();
  render(<VisualDesigner model={overlappingModel()} onChange={vi.fn()} />);
  expect(screen.queryByRole('note', { name: 'Layout quality' })).toBeNull();
});

test('a pinned-only problem explains why tidy cannot fix it and offers no preview', () => {
  const model = overlappingModel({ pinnedIds: ['a', 'b'] });
  render(<VisualDesigner model={model} onChange={vi.fn()} />);
  const note = screen.getByRole('note', { name: 'Layout quality' });
  expect(note.textContent).toMatch(/Pinned nodes overlap or sit too close/);
  expect(note.textContent).toMatch(/unpin them or use Layout/);
  expect(screen.queryByRole('button', { name: 'Preview tidy' })).toBeNull();
});

test('the hint is design-only, not shown on a read-only canvas', () => {
  render(<VisualDesigner model={overlappingModel()} onChange={vi.fn()} readOnly />);
  expect(screen.queryByRole('note', { name: 'Layout quality' })).toBeNull();
});
