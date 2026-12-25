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
import DocumentationPackButton from '../../src/ui/visual-designer/panels/DocumentationPackButton.jsx';
import { openPrintableHtml } from '../../src/reports/reportDownload.js';

afterEach(() => { cleanup(); vi.clearAllMocks(); });
const model = { id: 'm1', name: 'Pack model', stocks: [], flows: [], auxiliaries: [], constants: [] };

describe('DocumentationPackButton', () => {
  test('offers the parts, disables the run when none exists, and joins picture then model', async () => {
    render(<DocumentationPackButton model={model} />);
    fireEvent.click(screen.getByText('Pack'));
    await waitFor(() => expect(screen.getByLabelText(/Latest run report/).disabled).toBe(true));
    expect(screen.getByLabelText('Causal picture').disabled).toBe(false);
    fireEvent.click(screen.getByText('Open as web page'));
    await waitFor(() => expect(openPrintableHtml).toHaveBeenCalled());
    const html = openPrintableHtml.mock.calls[0][0];
    expect(html.indexOf('id="pack-picture"')).toBeLessThan(html.indexOf('id="pack-model"'));
    expect(html).not.toContain('id="pack-run"');
  });

  test('unticking the picture leaves it out', async () => {
    render(<DocumentationPackButton model={model} />);
    fireEvent.click(screen.getByText('Pack'));
    await waitFor(() => expect(screen.getByLabelText(/Latest run report/).disabled).toBe(true));
    fireEvent.click(screen.getByLabelText('Causal picture'));
    fireEvent.click(screen.getByText('Open as web page'));
    await waitFor(() => expect(openPrintableHtml).toHaveBeenCalled());
    expect(openPrintableHtml.mock.calls[0][0]).not.toContain('id="pack-picture"');
  });
});
