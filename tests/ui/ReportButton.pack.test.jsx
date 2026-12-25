import { describe, test, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../../src/reports/reportDownload.js', () => ({
  downloadBlob: vi.fn(), openAndPrintHtml: vi.fn(() => true), openPrintableHtml: vi.fn(() => true),
  safeFileStem: n => String(n || 'model').replace(/\s+/g, '-'),
}));
vi.mock('../../src/ui/shared/downloadText.js', () => ({ downloadText: vi.fn() }));
vi.mock('../../src/db/models.js', () => ({
  getInterviewSessions: vi.fn(async () => ({ data: [{ id: 's1' }] })),
  getInterviewSession: vi.fn(async () => ({ data: { extracted_state: {
    purpose: 'Why?', variables: [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }],
    causalLinks: [{ id: 'l', fromId: 'a', toId: 'b', polarity: '+' }] } } })),
  getRuns: vi.fn(async () => ({ data: [] })),
  getRun: vi.fn(),
}));
import ReportButton from '../../src/ui/shared/ReportButton.jsx';
import { openPrintableHtml } from '../../src/reports/reportDownload.js';

afterEach(() => { cleanup(); vi.clearAllMocks(); });
const model = { id: 'm1', name: 'Pack model', stocks: [{ id: 's', name: 'Stock', initialEquation: '1' }], flows: [], auxiliaries: [], constants: [] };

describe('ReportButton: the page you are on is ticked', () => {
  test('design ticks the model only; interview ticks the picture only', async () => {
    const { unmount } = render(<ReportButton page="design" model={model} />);
    fireEvent.click(screen.getByText('Report'));
    expect(screen.getByLabelText('Model documentation').checked).toBe(true);
    expect(screen.getByLabelText('Causal picture').checked).toBe(false);
    unmount();
    render(<ReportButton page="interview" model={model} />);
    fireEvent.click(screen.getByText('Report'));
    expect(screen.getByLabelText('Causal picture').checked).toBe(true);
    expect(screen.getByLabelText('Model documentation').checked).toBe(false);
  });

  test('one part is that report alone; two parts make the pack', async () => {
    render(<ReportButton page="interview" model={model} />);
    fireEvent.click(screen.getByText('Report'));
    await waitFor(() => expect(screen.getByLabelText(/Run report/).disabled).toBe(true));
    fireEvent.click(screen.getByText('Open as web page'));
    await waitFor(() => expect(openPrintableHtml).toHaveBeenCalled());
    expect(openPrintableHtml.mock.calls[0][0]).toContain('Interview picture report');
    expect(openPrintableHtml.mock.calls[0][0]).not.toContain('Documentation pack');
    openPrintableHtml.mockClear();
    fireEvent.click(screen.getByText('Report'));
    fireEvent.click(screen.getByLabelText('Model documentation'));
    fireEvent.click(screen.getByText('Open as web page'));
    await waitFor(() => expect(openPrintableHtml).toHaveBeenCalled());
    expect(openPrintableHtml.mock.calls[0][0]).toContain('Documentation pack');
  });
});
