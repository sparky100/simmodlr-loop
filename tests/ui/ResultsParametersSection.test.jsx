import { describe, test, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import ResultsParametersSection from '../../src/ui/execute/ResultsParametersSection.jsx';

afterEach(cleanup);

function model(overrides = {}) {
  return {
    stocks: [{ id: 's1', name: 'Inventory', initialEquation: '100' }],
    flows: [], auxiliaries: [],
    constants: [{ id: 'c1', name: 'Growth Rate', value: 0.05, description: 'How fast it grows' }],
    ...overrides,
  };
}

describe('ResultsParametersSection', () => {
  test('shows both constants and stock initial conditions', () => {
    render(<ResultsParametersSection model={model()} />);
    expect(screen.getByText('Growth Rate')).toBeTruthy();
    expect(screen.getByText('Inventory')).toBeTruthy();
    expect(screen.getByText('0.05')).toBeTruthy();
    expect(screen.getByText('100')).toBeTruthy();
  });

  test('a description renders as an info-icon tooltip, not inline text', () => {
    render(<ResultsParametersSection model={model()} />);
    expect(screen.queryByText('How fast it grows')).toBeNull();
    const icon = screen.getByTitle('How fast it grows');
    expect(icon).toBeTruthy();
  });

  test('a boolean constant shows ON/OFF, not a raw number', () => {
    const m = model({ constants: [{ id: 'c1', name: 'Feature Flag', value: 1, isBoolean: true }] });
    render(<ResultsParametersSection model={m} />);
    expect(screen.getByText('ON')).toBeTruthy();
  });

  test('a percent constant shows a formatted % value', () => {
    const m = model({ constants: [{ id: 'c1', name: 'Margin', value: 0.25, displayAsPercent: true }] });
    render(<ResultsParametersSection model={m} />);
    expect(screen.getByText('25%')).toBeTruthy();
  });

  test('a model with no parameters shows a plain message, not an empty box', () => {
    render(<ResultsParametersSection model={{ stocks: [], flows: [], auxiliaries: [], constants: [] }} />);
    expect(screen.getByText('No parameters.')).toBeTruthy();
  });

  test('renders flat (no sub-model group headers) when the model defines no sub-models', () => {
    render(<ResultsParametersSection model={model()} />);
    expect(screen.queryByText('Ungrouped')).toBeNull();
  });

  test('groups rows by sub-model when the model uses them', () => {
    const m = model({
      subModels: [{ id: 'sm1', name: 'Supply' }],
      constants: [
        { id: 'c1', name: 'Growth Rate', value: 0.05, subModelId: 'sm1' },
        { id: 'c2', name: 'Other Param', value: 1 }, // ungrouped
      ],
    });
    render(<ResultsParametersSection model={m} />);
    expect(screen.getByText('Supply')).toBeTruthy();
    expect(screen.getByText('Ungrouped')).toBeTruthy();
    expect(screen.getByText('Growth Rate')).toBeTruthy();
    expect(screen.getByText('Other Param')).toBeTruthy();
  });
});

// The read-only Parameters list is a lookup, not a second editor: its filter
// only narrows what is shown, and its override marks say what the run used.
describe('ResultsParametersSection — filtering and overrides', () => {
  function many(overrides = {}) {
    return model({
      subModels: [
        { id: 'sm1', name: 'Supply' },
        { id: 'sm2', name: 'Demand' },
      ],
      stocks: [{ id: 's1', name: 'Inventory', initialEquation: '100', subModelId: 'sm1' }],
      constants: [
        { id: 'c1', name: 'Growth Rate', value: 0.05, subModelId: 'sm1' },
        { id: 'c2', name: 'Unit Rate', value: 12, subModelId: 'sm2' },
        { id: 'c3', name: 'Other One', value: 1, subModelId: 'sm1' },
        { id: 'c4', name: 'Other Two', value: 2, subModelId: 'sm2' },
        { id: 'c5', name: 'Other Three', value: 3 },
        { id: 'c6', name: 'Other Four', value: 4 },
        { id: 'c7', name: 'Other Five', value: 5 },
      ],
      ...overrides,
    });
  }

  test('a long list gets a name search and a sub-model filter, and Clear restores it', () => {
    render(<ResultsParametersSection model={many()} />);
    expect(screen.getByText('8 of 8 parameters')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Filter parameters by name'), { target: { value: 'unit rate' } });
    expect(screen.getByText('1 of 8 parameters')).toBeTruthy();
    expect(screen.getByText('Unit Rate')).toBeTruthy();
    expect(screen.queryByText('Growth Rate')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByText('8 of 8 parameters')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Filter parameters by sub-model'), { target: { value: 'sm1' } });
    expect(screen.getByText('3 of 8 parameters')).toBeTruthy(); // Inventory, Growth Rate, Other One
    expect(screen.queryByText('Unit Rate')).toBeNull();
  });

  test('marks a slider override and links to its slider', () => {
    const onGo = vi.fn();
    render(
      <ResultsParametersSection
        model={many()}
        overrideLabels={new Map([['c1', 'Set by the Parameters slider']])}
        sliderIds={new Set(['c1'])}
        onGoToSlider={onGo}
      />,
    );
    expect(screen.getByText('Set by the Parameters slider')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Go to slider' }));
    expect(onGo).toHaveBeenCalledWith('c1');
  });

  test('an override with no slider gets no link', () => {
    render(
      <ResultsParametersSection
        model={many()}
        overrideLabels={new Map([['c1', 'Set by a case']])}
        sliderIds={new Set()}
        onGoToSlider={() => {}}
      />,
    );
    expect(screen.getByText('Set by a case')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Go to slider' })).toBeNull();
  });

  test('a saved run can say the value differs from the model as it is now', () => {
    const runModel = many();
    const current = many();
    current.constants = current.constants.map(c => (c.id === 'c1' ? { ...c, value: 0.2 } : c));
    render(<ResultsParametersSection model={runModel} compareModel={current} />);
    expect(screen.getByText('Differs from the current model')).toBeTruthy();
  });
});
