import { describe, test, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import ResultsAtAGlance from '../../src/ui/execute/ResultsAtAGlance.jsx';

afterEach(cleanup);

const model = {
  stocks: [{ id: 's1', name: 'Customers', units: 'people' }],
  flows: [],
  auxiliaries: [],
  goals: [
    { id: 'g1', label: 'Customers above 10', variableId: 's1', metric: 'stock final value', operator: '>', target: 10 },
    { id: 'g2', label: 'Cash stays positive', variableId: 's1', metric: 'always', operator: '>', target: 0 },
  ],
};

const goalsEval = [
  { ...model.goals[0], actual: 12, pass: true, evaluated: true },
  { ...model.goals[1], actual: null, pass: false, evaluated: true, violatedAt: 2 },
];

const headlineRows = [
  { key: 's1', label: 'Customers', unit: 'people', value: 1234 },
];

describe('ResultsAtAGlance', () => {
  test('shows each goal as met or missed, with actual and target', () => {
    render(<ResultsAtAGlance model={model} result={{ timeAxis: [0] }} goals={model.goals} goalsEval={goalsEval} headlineRows={headlineRows} />);
    expect(screen.getByRole('listitem', { name: 'Customers above 10: met' })).toBeTruthy();
    expect(screen.getByRole('listitem', { name: 'Cash stays positive: missed' })).toBeTruthy();
    expect(screen.getByText('12 people > 10.0 people')).toBeTruthy();
    expect(screen.getByText(/always > 0.00 people/)).toBeTruthy();
    expect(screen.getByText(/violated at t=2/)).toBeTruthy();
    // Visible status words sit beside the icon, not just colour.
    expect(screen.getByText('Met')).toBeTruthy();
    expect(screen.getByText('Missed')).toBeTruthy();
  });

  test('shows the headline figures compactly, with the exact value on hover', () => {
    render(<ResultsAtAGlance model={model} result={{ timeAxis: [0] }} goals={model.goals} goalsEval={goalsEval} headlineRows={headlineRows} />);
    expect(screen.getByText('1.2k')).toBeTruthy();
    expect(screen.getByText('1.2k').title).toBe('1,234 people');
  });

  test('"Edit goals" is the editor entry point and opens the editor in place', () => {
    const onEditGoals = vi.fn();
    const { rerender } = render(<ResultsAtAGlance model={model} result={null} goals={[]} goalsEval={[]} headlineRows={[]} onEditGoals={onEditGoals} />);
    const button = screen.getByRole('button', { name: 'Edit goals' });
    fireEvent.click(button);
    expect(onEditGoals).toHaveBeenCalledTimes(1);
    rerender(
      <ResultsAtAGlance
        model={model} result={null} goals={[]} goalsEval={[]} headlineRows={[]}
        onEditGoals={onEditGoals} editingGoals goalsEditor={<div>GOALS_EDITOR</div>}
      />,
    );
    expect(screen.getByRole('button', { name: 'Done editing' })).toBeTruthy();
    // Not a separate block above the results: the editor is inside the
    // At-a-glance card, under the goals it edits.
    const card = screen.getByTestId('results-at-a-glance');
    expect(card.contains(screen.getByText('GOALS_EDITOR'))).toBe(true);
  });

  test('without a headline choice it offers the settings; a stale choice says it was not recorded', () => {
    const onChooseHeadlines = vi.fn();
    const { rerender } = render(
      <ResultsAtAGlance
        model={model} result={{ timeAxis: [0] }} goals={[]} goalsEval={[]} headlineRows={[]}
        onChooseHeadlines={onChooseHeadlines}
      />,
    );
    expect(screen.getByText(/No headline figures chosen/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Choose headline figures' }));
    expect(onChooseHeadlines).toHaveBeenCalledTimes(1);

    rerender(
      <ResultsAtAGlance
        model={model} result={{ timeAxis: [0] }} goals={[]} goalsEval={[]} headlineRows={[]}
        headlineChoiceCount={2}
      />,
    );
    expect(screen.getByText('The chosen headline figures were not recorded in this run.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Choose headline figures' })).toBeNull();
  });

  test('before a run it says the figures arrive with the run; without an editor and without content it renders nothing', () => {
    const { rerender } = render(
      <ResultsAtAGlance model={model} result={null} goals={model.goals} goalsEval={[]} headlineRows={[]} headlineChoiceCount={1} />,
    );
    expect(screen.getByText('Run the model to see them.')).toBeTruthy();
    rerender(<ResultsAtAGlance model={{ ...model, goals: [] }} result={null} goals={[]} goalsEval={[]} headlineRows={[]} />);
    expect(screen.queryByTestId('results-at-a-glance')).toBeNull();
  });
});

describe('ResultsAtAGlance: behaviour you described', () => {
  const withMode = { ...model, referenceModes: [{ id: 'rm1', variableId: 's1', description: 'Customers keep growing', trendSketch: 'steady growth' }] };
  const run = timeSeries => ({ timeAxis: timeSeries.map((_, i) => i), timeSeries: { s1: timeSeries } });

  test('says when the run does not show the behaviour that was described', () => {
    render(<ResultsAtAGlance model={withMode} result={run([5, 8, 12, 14, 12, 8, 4, 1, 0, 0])} goals={[]} goalsEval={[]} headlineRows={[]} />);
    expect(screen.getByTestId('behaviour-described')).toBeTruthy();
    expect(screen.getByText('Looks different')).toBeTruthy();
  });

  test('says when it does', () => {
    render(<ResultsAtAGlance model={withMode} result={run([5, 6, 8, 10, 13, 17, 22, 28, 35, 43])} goals={[]} goalsEval={[]} headlineRows={[]} />);
    expect(screen.getByText('Matches')).toBeTruthy();
  });

  test('shows nothing without a reference mode', () => {
    render(<ResultsAtAGlance model={model} result={run([1, 2, 3])} goals={model.goals} goalsEval={goalsEval} headlineRows={headlineRows} />);
    expect(screen.queryByTestId('behaviour-described')).toBeNull();
  });
});
