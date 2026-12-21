// The dependency view's header is one compact row: the variable's name, the
// controls, and the view's own actions as icons. The full title and the
// reading guide ("Left: what it depends on…") are tooltips, not text.
import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, within, cleanup } from '@testing-library/react';
import FocusedDependencyView from '../../src/ui/visual-designer/FocusedDependencyView.jsx';
import { PALETTES } from '../../src/ui/shared/ThemeContext.jsx';
import ukPower from '../fixtures/uk-power.json';

beforeAll(() => {
  window.matchMedia = query => ({ matches: false, media: query, addEventListener() {},
    removeEventListener() {}, addListener() {}, removeListener() {} });
});
afterEach(cleanup);

function renderView() {
  return render(<FocusedDependencyView model={{ ...ukPower, id: 'uk' }} targetId="s_ws" selectedId="a_intshare"
    onSelect={vi.fn()} onRefocus={vi.fn()} onExit={vi.fn()} onShowInExplorer={vi.fn()} palette={PALETTES.light} />);
}

describe('compact dependency view header', () => {
  test('shows the name, with the full title as its tooltip', () => {
    renderView();
    const header = screen.getByTestId('focus-header');
    const title = within(header).getByTitle('Dependencies and influences of wind_solar_capacity');
    expect(title.textContent).toBe('wind_solar_capacity');
    expect(header.textContent).not.toContain('Dependencies and influences of');
  });

  test('the reading guide is an info tooltip, not a line of text', () => {
    renderView();
    const header = screen.getByTestId('focus-header');
    const guide = within(header).getByLabelText(/Left: what it depends on\. Right: what it influences\./);
    expect(guide.getAttribute('title')).toMatch(/Dashed edges show feedback/);
    expect(header.textContent).not.toMatch(/Left: what it depends on|Dashed edges/);
    expect(header.textContent).not.toContain('Arrange by');
  });

  test('the view actions are icons with names, and the selection buttons do not repeat the name', () => {
    renderView();
    const header = screen.getByTestId('focus-header');
    for (const name of ['Show in Explorer', 'Download image', 'Print', 'Exit dependency view']) {
      const button = within(header).getByRole('button', { name });
      expect(button.textContent).toBe('');
      expect(button.getAttribute('title')).toBeTruthy();
    }
    expect(within(header).getByRole('button', { name: 'Refocus on intermittent_share' }).textContent).toBe('Refocus');
    expect(within(header).getByRole('combobox', { name: 'Loops through wind_solar_capacity' }).options[0].textContent).toMatch(/^Loops \(\d+\+?\)$/);
  });
});
