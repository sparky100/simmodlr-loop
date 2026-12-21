import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import ModelFitPanel from '../../src/ui/execute/ModelFitPanel.jsx';

// Real html2canvas needs a working <canvas> 2D context jsdom doesn't
// provide — mocked so the PNG-export test below exercises this panel's
// own wiring, not chartExport.js's actual rendering.
vi.mock('../../src/ui/shared/charts/chartExport.js', () => ({ exportChartAsPng: vi.fn(() => Promise.resolve()) }));
afterEach(cleanup);

function model() {
  return {
    stocks: [{ id: 'pop', name: 'Population', units: 'people' }],
    flows: [], auxiliaries: [], constants: [],
    evidence: [{ id: 'ev1', type: 'data', description: 'Census', dataPoints: [{ time: 0, value: 0 }, { time: 10, value: 10 }] }],
    backingLinks: [{ id: 'bl1', recordType: 'evidence', recordId: 'ev1', targetType: 'stock', targetId: 'pop' }],
  };
}

function result() {
  return { timeAxis: [0, 5, 10], timeSeries: { pop: [0, 5, 10] } };
}

describe('ModelFitPanel — PNG export', () => {
  // User report: "we have a PNG download for the overlay diagram - can we
  // have that everywhere a diagram is shown".
  test('the Observed vs Simulated mini-chart gets its own PNG export button, named after the variable', () => {
    render(<ModelFitPanel model={model()} result={result()} />);
    expect(screen.getByRole('button', { name: 'PNG' })).toBeTruthy();
  });

  test('one PNG button per fitted variable', () => {
    const m = model();
    m.stocks.push({ id: 'other', name: 'Other', units: '' });
    m.evidence.push({ id: 'ev2', type: 'data', dataPoints: [{ time: 0, value: 1 }, { time: 10, value: 2 }] });
    m.backingLinks.push({ id: 'bl2', recordType: 'evidence', recordId: 'ev2', targetType: 'stock', targetId: 'other' });
    const r = { timeAxis: [0, 5, 10], timeSeries: { pop: [0, 5, 10], other: [1, 1.5, 2] } };
    render(<ModelFitPanel model={m} result={r} />);
    expect(screen.getAllByRole('button', { name: 'PNG' })).toHaveLength(2);
  });

  test('no chart (and no PNG button) before a result exists', () => {
    render(<ModelFitPanel model={model()} result={null} />);
    expect(screen.queryByRole('button', { name: 'PNG' })).toBeNull();
  });
});

describe('ModelFitPanel — plain-language fit', () => {
  test('leads with a verdict in words and keeps the statistics behind a toggle', () => {
    const r = { timeAxis: [0, 5, 10], timeSeries: { pop: [1, 6, 11] } };
    const m = model();
    m.evidence[0].dataPoints = [{ time: 0, value: 10 }, { time: 10, value: 20 }];
    render(<ModelFitPanel model={m} result={{ timeAxis: [0, 5, 10], timeSeries: { pop: [10, 15, 21] } }} />);
    const verdict = screen.getByTestId('fit-verdict').textContent;
    expect(verdict).toMatch(/typically 2.5% away from the data — a close fit/);
    expect(verdict).toMatch(/Population: typically 2.5% off/);
    expect(screen.queryByTestId('fit-numbers')).toBeNull();
    fireEvent.click(screen.getByText(/Show the numbers/));
    expect(screen.getByTestId('fit-numbers').textContent).toMatch(/RMSE/);
  });

  test('offers to improve the fit when given somewhere to go', () => {
    const onImprove = vi.fn();
    const m = model();
    m.evidence[0].dataPoints = [{ time: 0, value: 10 }, { time: 10, value: 20 }];
    render(<ModelFitPanel model={m} result={{ timeAxis: [0, 10], timeSeries: { pop: [20, 40] } }} onImprove={onImprove} />);
    fireEvent.click(screen.getByText('Improve this fit →'));
    expect(onImprove).toHaveBeenCalled();
  });

  test('data on a subscripted variable is named as not compared instead of crashing', () => {
    const m = model();
    m.stocks[0].subscripts = ['region'];
    const r = { timeAxis: [0, 10], timeSeries: { pop: [{ N: 1, S: 2 }, { N: 3, S: 4 }] } };
    render(<ModelFitPanel model={m} result={r} />);
    expect(screen.getByTestId('fit-skipped').textContent).toMatch(/Not compared: Population/);
  });
});
