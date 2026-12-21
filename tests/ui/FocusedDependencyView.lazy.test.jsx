// A large model defers the reverse influence index: the Both view paints a
// short "Building influences…" state first, and offers the dependencies-only
// view as an escape that needs no reverse index.
import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import FocusedDependencyView from '../../src/ui/visual-designer/FocusedDependencyView.jsx';
import { PALETTES } from '../../src/ui/shared/ThemeContext.jsx';

beforeAll(() => {
  window.matchMedia = query => ({ matches: false, media: query, addEventListener() {},
    removeEventListener() {}, addListener() {}, removeListener() {} });
});
afterEach(cleanup);

// 301 variables: just over the synchronous-build threshold.
const wide = {
  id: 'wide-focus',
  name: 'Wide focus',
  stocks: [], flows: [], constants: [], tableFunctions: [],
  auxiliaries: [
    { id: 'target', name: 'Target', equation: 'A0' },
    ...Array.from({ length: 300 }, (_, i) => ({ id: `a${i}`, name: `A${i}`, equation: '1' })),
  ],
};

function renderView() {
  return render(<FocusedDependencyView model={wide} targetId="target" selectedId={null}
    onSelect={vi.fn()} onRefocus={vi.fn()} onExit={vi.fn()} palette={PALETTES.dark} />);
}

describe('Both on a large model', () => {
  test('paints the building state, then the Both view', async () => {
    renderView();
    expect(screen.getByRole('status').textContent).toContain('Building influences');
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Exploration direction' })).toBeTruthy(),
      { timeout: 30000 });
    expect(screen.getByTitle('Dependencies and influences of Target')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  test('dependencies only skips the reverse index', () => {
    renderView();
    fireEvent.click(screen.getByRole('button', { name: 'Show dependencies only' }));
    expect(screen.getByRole('combobox', { name: 'Exploration direction' }).value).toBe('dependencies');
    expect(screen.getByTitle('Dependencies of Target')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });
});
