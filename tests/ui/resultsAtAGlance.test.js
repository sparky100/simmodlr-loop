import { describe, test, expect } from 'vitest';
import {
  finalValueOf, goalActualText, goalConditionText, goalGapText, goalNotCheckedReason, goalStatusText,
  headlineExactText, headlineRowsFor, headlineValueText, isAssertionGoal, pluralizeUnit,
} from '../../src/ui/execute/resultsAtAGlance.js';
import { ALL_SEGMENTS } from '../../src/ui/execute/resultsSeries.js';

const model = {
  stocks: [
    { id: 's1', name: 'Customers', units: 'people' },
    { id: 's2', name: 'Cash', units: '£' },
  ],
  flows: [{ id: 'f1', name: 'Churn', units: 'people/year' }],
  auxiliaries: [],
  experimentDefaults: { outputVariables: ['s1'] },
};

const series = [
  { key: 's1', id: 's1', element: null, label: 'Customers', unit: 'people' },
  { key: 's2', id: 's2', element: null, label: 'Cash', unit: '£' },
  { key: 'f1', id: 'f1', element: null, label: 'Churn', unit: 'people/year' },
];

const segmented = [
  { key: 's1::East', id: 's1', element: 'East', label: 'Customers[East]', unit: 'people' },
  { key: 's1::West', id: 's1', element: 'West', label: 'Customers[West]', unit: 'people' },
  {
    key: 's1::' + ALL_SEGMENTS, id: 's1', element: ALL_SEGMENTS, aggregate: 'sum',
    elements: ['East', 'West'], label: 'Customers (all segments)', unit: 'people',
  },
];

describe('resultsAtAGlance — headline values', () => {
  test('reads the last finite value, skipping a missing final element', () => {
    const result = { timeAxis: [0, 1, 2], timeSeries: { s1: [10, 12, null] } };
    expect(finalValueOf(result, series[0])).toBe(12);
    expect(finalValueOf({ timeAxis: [0, 1, 2], timeSeries: { s1: [{ East: 1, West: 2 }, { East: 3, West: 4 }, { East: 5 }] } }, segmented[2])).toBe(5);
    expect(finalValueOf({ timeAxis: [], timeSeries: {} }, series[0])).toBeNull();
  });

  test('headline rows follow the series passed in (the caller has already scoped the segment)', () => {
    const result = { timeAxis: [0, 1], timeSeries: { s1: [10, 12], s2: [1, 2] } };
    expect(headlineRowsFor(result, [series[0], series[1]])).toEqual([
      { key: 's1', label: 'Customers', unit: 'people', value: 12, decimals: 1 },
      { key: 's2', label: 'Cash', unit: '£', value: 2, decimals: 1 },
    ]);
    expect(headlineRowsFor(null, series)).toEqual([]);
  });

  test('the card shows the compact ladder and the hover title keeps the exact figure', () => {
    expect(headlineValueText(202281871053)).toBe('202.3B');
    expect(headlineValueText(1234)).toBe('1.2k');
    expect(headlineValueText(null)).toBe('—');
    expect(headlineExactText(202281871053, '£/year')).toBe('£202,281,871,053/year');
  });
});

describe('resultsAtAGlance — goal wording', () => {
  test('a summary goal reads actual, operator and target on the same units', () => {
    const goal = { metric: 'stock final value', operator: '>=', target: 5, actual: 7.25 };
    expect(goalConditionText(goal, 'people')).toBe('>= 5.0 people');
    expect(goalActualText(goal, 'people')).toBe('7.3 people');
    expect(isAssertionGoal(goal)).toBe(false);
  });

  test('an assertion goal states the condition; it has no single actual value', () => {
    const goal = { metric: 'always', operator: '<', target: 5 };
    expect(isAssertionGoal(goal)).toBe(true);
    expect(goalActualText(goal, 'people')).toBe('');
    expect(goalConditionText(goal, 'people')).toBe('< 5.0 people');
  });

  test('not-checked says why, and is distinct from failed', () => {
    expect(goalNotCheckedReason({ evaluated: false, subscripted: true })).toMatch(/one element/);
    expect(goalNotCheckedReason({ evaluated: false, elementMissing: true })).toMatch(/element/);
    expect(goalNotCheckedReason({ evaluated: false })).toBe('not checked');
    expect(goalNotCheckedReason({ evaluated: true, pass: false })).toBe('');
  });

  test('status words are explicit, beside the icon', () => {
    expect(goalStatusText({ evaluated: true, pass: true })).toBe('Met');
    expect(goalStatusText({ evaluated: true, pass: false })).toBe('Missed');
    expect(goalStatusText({ evaluated: false })).toBe('Not checked');
    expect(goalStatusText(null)).toBe('Not checked');
  });

  test('a missed goal states the gap in the pluralised units', () => {
    expect(pluralizeUnit('home', 28430)).toBe('homes');
    expect(pluralizeUnit('home', 1)).toBe('home');
    expect(pluralizeUnit('people', 10)).toBe('people');
    expect(pluralizeUnit('£/year', 10)).toBe('£/year');
    expect(goalGapText({ evaluated: true, pass: false, operator: '>', actual: 271570, target: 300000 }, 'home'))
      .toBe('28,430 homes short');
    expect(goalGapText({ evaluated: true, pass: false, operator: '<=', actual: 12, target: 10 }, 'people'))
      .toBe('2 people above target');
    expect(goalGapText({ evaluated: true, pass: false, metric: 'always', operator: '<', actual: null, target: 0 }, 'x'))
      .toBe('');
  });

  test('a narrow-range headline keeps the decimals its series needs', () => {
    const result = { timeAxis: [0, 1, 2], timeSeries: { s1: [0.27, 0.34, 0.31] } };
    const [row] = headlineRowsFor(result, [series[0]]);
    expect(row.decimals).toBeGreaterThanOrEqual(2);
    expect(headlineValueText(row.value, row.decimals)).toBe('0.31');
  });
});
