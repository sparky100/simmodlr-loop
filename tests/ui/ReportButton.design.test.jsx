import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import ReportButton from '../../src/ui/shared/ReportButton.jsx';

vi.mock('../../src/reports/reportDownload.js', () => ({
  downloadBlob: vi.fn(),
  openAndPrintHtml: vi.fn(() => true),
  openPrintableHtml: vi.fn(() => true),
  safeFileStem: (name) => String(name || 'model').replace(/\s+/g, '-'),
  blobToText: (blob) => Promise.resolve(String(blob)),
}));
vi.mock('../../src/db/models.js', () => ({ getInterviewSessions: vi.fn(), getInterviewSession: vi.fn(), getRuns: vi.fn(), getRun: vi.fn() }));
vi.mock('../../src/ui/shared/downloadText.js', () => ({
  downloadText: vi.fn(),
}));

import { openAndPrintHtml, openPrintableHtml, downloadBlob } from '../../src/reports/reportDownload.js';
import { downloadText } from '../../src/ui/shared/downloadText.js';
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const model = {
  name: 'Energy pathways',
  description: 'A decarbonisation pathway model.',
  stocks: [{ id: 's1', name: 'Capacity', units: 'GW', initialEquation: '10' }],
  flows: [], auxiliaries: [], constants: [],
  subModels: [{ id: 'sm1', name: 'Supply' }],
};

function choose(item) {
  fireEvent.click(screen.getByText('Report'));
  fireEvent.click(screen.getByText(item));
}

describe('ReportButton', () => {
  test('is one button with a menu of formats', () => {
    render(<ReportButton page="design" model={model} />);
    expect(screen.queryByText('.md')).toBeNull();
    fireEvent.click(screen.getByText('Report'));
    expect(screen.getAllByRole('menuitem').map(b => b.textContent)).toEqual([
      'Open as web page', 'Save as PDF…', 'Download Markdown (.md)', 'Download web page (.html)',
    ]);
  });

  // Simon: the documentation should show on screen, not go straight to
  // the print dialog.
  test('opens as a web page without the print dialog', async () => {
    render(<ReportButton page="design" model={model} />);
    choose('Open as web page');
    await waitFor(() => expect(openPrintableHtml).toHaveBeenCalled());
    expect(openAndPrintHtml).not.toHaveBeenCalled();
    const [html, title] = openPrintableHtml.mock.calls[0];
    expect(html).toContain('Energy pathways');
    expect(html).toContain('Capacity');
    expect(title).toContain('Model Documentation');
  });

  test('saves as PDF through the print dialog', async () => {
    render(<ReportButton page="design" model={model} />);
    choose('Save as PDF…');
    await waitFor(() => expect(openAndPrintHtml).toHaveBeenCalled());
    expect(openAndPrintHtml.mock.calls[0][0]).toContain('Capacity');
  });

  test('downloads it as Markdown', async () => {
    render(<ReportButton page="design" model={model} />);
    choose('Download Markdown (.md)');
    await waitFor(() => expect(downloadText).toHaveBeenCalled());
    const [text, filename] = downloadText.mock.calls[0];
    expect(filename).toBe('Energy-pathways-documentation.md');
    expect(text).toContain('# Energy pathways');
    expect(text).toContain('Capacity');
  });

  test('downloads it as an HTML file', async () => {
    render(<ReportButton page="design" model={model} />);
    choose('Download web page (.html)');
    await waitFor(() => expect(downloadBlob).toHaveBeenCalled());
    expect(downloadBlob.mock.calls[0][1]).toBe('Energy-pathways-documentation.html');
  });

  test('a blocked window falls back to downloading it', async () => {
    openPrintableHtml.mockReturnValueOnce(false);
    render(<ReportButton page="design" model={model} />);
    choose('Open as web page');
    await waitFor(() => expect(downloadBlob).toHaveBeenCalled());
    expect(await screen.findByText(/blocked the new window/i)).toBeTruthy();
  });

  // The documentation is built from the live model, so it includes
  // unsaved edits — that is the right thing for a design document.
  test('documents the model as it is now, edits included', async () => {
    render(<ReportButton page="design" model={{
      ...model,
      stocks: [...model.stocks, { id: 's2', name: 'Emissions', units: 't/yr', initialEquation: '5' }],
    }} />);
    choose('Open as web page');
    await waitFor(() => expect(openPrintableHtml).toHaveBeenCalled());
    expect(openPrintableHtml.mock.calls[0][0]).toContain('Emissions');
  });
});
