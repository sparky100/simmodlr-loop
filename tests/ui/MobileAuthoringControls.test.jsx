import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
const capture = vi.hoisted(() => vi.fn());
const openDocument = vi.hoisted(() => vi.fn(() => true));
vi.mock('../../src/ui/visual-designer/canvasExport.js', () => ({ getModelImageDataUrl: capture }));
vi.mock('../../src/reports/reportDownload.js', async original => ({ ...await original(), openPrintableHtml: openDocument }));
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';
import FormsEditor from '../../src/ui/editors/FormsEditor.jsx';
import LayoutMenu from '../../src/ui/visual-designer/panels/LayoutMenu.jsx';

const model = { id: 'mobile-authoring', name: 'Mobile model', stocks: [{ id: 's', name: 'Amount', initialEquation: '1' }, { id: 's2', name: 'Other', initialEquation: '0' }],
  flows: [], auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [], graph: { nodes: {}, edges: [] }, experimentDefaults: {} };
function viewport(width) {
  window.matchMedia = query => ({ matches: query.includes('max-width') ? width <= Number(query.match(/max-width:\s*(\d+)/)?.[1] || 0) : false,
    addEventListener() {}, removeEventListener() {} });
}
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); capture.mockReset(); openDocument.mockClear(); });

describe('mobile authoring controls', () => {
  test.each([360, 390, 430])('%ipx canvas buttons retain accessible actions with compact touch targets', async width => {
    viewport(width);
    capture.mockResolvedValue('data:image/png;base64,AAA');
    const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const { container } = render(<VisualDesigner model={model} onChange={vi.fn()} />);
    const toolbar = within(screen.getByTestId('canvas-toolbar-container'));
    for (const name of ['View: Full', 'Layout', 'Download diagram', 'Documentation']) {
      const button = toolbar.getByRole('button', { name, exact: true });
      expect(button.style.width).toBe('44px');
      expect(button.style.minHeight).toBe('44px');
      expect(button.textContent).toBe('');
      expect(button.querySelector('svg')).toBeTruthy();
      expect(button.title).toBeTruthy();
    }
    fireEvent.click(toolbar.getByRole('button', { name: 'View: Full' }));
    expect(screen.getByRole('dialog', { name: 'View options' })).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Constants' }));
    expect(screen.getByRole('checkbox', { name: 'Constants' }).checked).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(toolbar.getByRole('button', { name: 'Layout' }));
    expect(screen.getByRole('menuitem', { name: 'Tidy unpinned' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(toolbar.getByRole('button', { name: 'Download diagram' }));
    await waitFor(() => expect(download).toHaveBeenCalledOnce());
    fireEvent.click(toolbar.getByRole('button', { name: 'Documentation' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open as web page' }));
    await waitFor(() => expect(openDocument).toHaveBeenCalledOnce());
    fireEvent.click(container.querySelector('.react-flow__node[data-id="s"]'));
    const focus = toolbar.getByRole('button', { name: 'Explore connections', exact: true });
    expect(focus.style.width).toBe('44px');
    expect(focus.textContent).toBe('');
    fireEvent.click(focus);
    expect(screen.getByRole('region', { name: 'Dependency view' })).toBeTruthy();
  });
  test('compact Layout invokes the same supplied action', () => {
    const tidy = vi.fn();
    render(<LayoutMenu compact items={[{ label: 'Tidy', onClick: tidy }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Layout' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Tidy' }));
    expect(tidy).toHaveBeenCalledOnce();
  });
  test.each([800, 1280])('%ipx retains desktop toolbar text', width => {
    viewport(width);
    render(<VisualDesigner model={model} onChange={vi.fn()} />);
    const toolbar = within(screen.getByTestId('canvas-toolbar-container'));
    expect(toolbar.getByRole('button', { name: 'View: Full' }).textContent).toContain('View');
    expect(toolbar.getByRole('button', { name: 'Layout' }).textContent).toContain('Layout');
    expect(toolbar.getByRole('button', { name: 'Diagram' }).textContent).toBe('Diagram');
    expect(toolbar.getByRole('button', { name: /Documentation/ }).textContent).toContain('Documentation');
  });
  test.each([360, 390, 430])('%ipx Details keeps all categories in a local scroll row and scrolls the active tab into view', width => {
    viewport(width);
    render(<FormsEditor model={model} onChange={vi.fn()} />);
    const row = screen.getByRole('tablist', { name: 'Details categories' });
    expect(row.style.flexWrap).toBe('nowrap');
    expect(row.style.overflowX).toBe('auto');
    expect(within(row).getAllByRole('tab').map(tab => tab.textContent)).toEqual([
      'Stocks', 'Flows', 'Auxiliaries', 'Constants', 'Table Functions', 'Causal Links', 'Subscripts', 'Sub-models', 'Evidence', 'Assumptions',
    ]);
    row.getBoundingClientRect = () => ({ left: 0, right: width });
    const assumptions = within(row).getByRole('tab', { name: 'Assumptions' });
    assumptions.getBoundingClientRect = () => ({ left: 700, right: 810 });
    fireEvent.click(assumptions);
    expect(row.scrollLeft).toBe(810 - width);
    expect(assumptions.getAttribute('aria-selected')).toBe('true');
    const stocks = within(row).getByRole('tab', { name: 'Stocks' });
    stocks.getBoundingClientRect = () => ({ left: -(810 - width), right: -(810 - width) + 80 });
    fireEvent.click(stocks);
    expect(row.scrollLeft).toBe(0);
  });
});
