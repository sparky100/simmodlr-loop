import { describe, test, expect } from 'vitest';
import { formatConstantBadgeValue, formatDateTick, formatDateAtStep, stepMsOf, formatDuration, formatGoalValue, formatDt, formatCompactNumber, formatAxisTick, formatMetricNumber, formatTooltipValue, decimalsForStep, decimalsForRange } from '../../src/ui/shared/charts/formatValue.js';

describe('formatDateAtStep', () => {
  const DAY = 86400000;
  const T = Date.parse('2025-02-08T06:00:00');

  test('a years run stepping in DT 1/16 (~23 days) shows full dates, not the same year on every row', () => {
    expect(formatDateAtStep(T, 0.0625 * 365.25 * DAY, 'years')).toBe('Feb 8, 2025');
  });

  test('coarser steps fall back to month, then to the unit format', () => {
    expect(formatDateAtStep(T, 0.25 * 365.25 * DAY, 'years')).toBe('Feb 2025');
    expect(formatDateAtStep(T, 365.25 * DAY, 'years')).toBe('2025');
    expect(formatDateAtStep(T, 30 * DAY, 'quarters')).toBe('Feb 2025');
    expect(formatDateAtStep(T, 91 * DAY, 'quarters')).toBe('Q1 2025');
    expect(formatDateAtStep(T, 30 * DAY, 'months')).toBe('Feb 2025');
  });

  test('sub-day steps add the time of day; unknown step keeps the unit format', () => {
    expect(formatDateAtStep(T, DAY / 4, 'days')).toBe('Feb 8, 2025 06:00');
    expect(formatDateAtStep(T, undefined, 'years')).toBe('2025');
    expect(formatDateAtStep(undefined, DAY, 'years')).toBe('');
  });

  test('stepMsOf reads the gap between the first two rows', () => {
    expect(stepMsOf([{ date: 10 }, { date: 35 }], r => r.date)).toBe(25);
    expect(stepMsOf([{ date: 10 }], r => r.date)).toBeUndefined();
  });
});

describe('formatDateTick', () => {
  const JAN_2026 = Date.parse('2026-01-15');
  const DEC_2026 = Date.parse('2026-12-15');
  const MIDDAY = Date.parse('2026-01-15T12:30:00');

  test('falls back to a full date when no time unit is given (backward compatible)', () => {
    expect(formatDateTick(JAN_2026)).toBe('Jan 15, 2026');
    expect(formatDateTick(undefined)).toBe('');
    expect(formatDateTick(NaN)).toBe('');
  });

  test('years show just the year', () => {
    expect(formatDateTick(JAN_2026, 'years')).toBe('2026');
    expect(formatDateTick(DEC_2026, 'years')).toBe('2026');
  });

  test('quarters show the quarter and year', () => {
    expect(formatDateTick(JAN_2026, 'quarters')).toBe('Q1 2026');
    expect(formatDateTick(DEC_2026, 'quarters')).toBe('Q4 2026');
  });

  test('months show month and year', () => {
    expect(formatDateTick(JAN_2026, 'months')).toBe('Jan 2026');
    expect(formatDateTick(DEC_2026, 'months')).toBe('Dec 2026');
  });

  test('weeks and days keep the full date', () => {
    expect(formatDateTick(JAN_2026, 'weeks')).toBe('Jan 15, 2026');
    expect(formatDateTick(JAN_2026, 'days')).toBe('Jan 15, 2026');
  });

  test('seconds include the time of day', () => {
    expect(formatDateTick(MIDDAY, 'seconds')).toBe('Jan 15, 2026 12:30');
  });

  test('unknown units keep the full-date default', () => {
    expect(formatDateTick(JAN_2026, 'unitless')).toBe('Jan 15, 2026');
    expect(formatDateTick(JAN_2026, 'fortnights')).toBe('Jan 15, 2026');
  });
});

describe('formatConstantBadgeValue', () => {
  test('short values render exactly as typed', () => {
    expect(formatConstantBadgeValue(200)).toBe('200');
    expect(formatConstantBadgeValue(0.1)).toBe('0.1');
    expect(formatConstantBadgeValue(-5)).toBe('-5');
    expect(formatConstantBadgeValue(0)).toBe('0');
    expect(formatConstantBadgeValue(100000)).toBe('100000'); // 6 chars — fits the badge
  });

  test('a value right at the budget boundary stays raw', () => {
    expect(formatConstantBadgeValue(123456789)).toBe('123456789'); // 9 chars
  });

  test('long numeric values switch to exponential notation so they cannot overflow the badge', () => {
    expect(formatConstantBadgeValue(1234567890123)).toBe('1.23e+12');
    expect(formatConstantBadgeValue(0.123456789)).toBe('1.23e-1');
    expect(formatConstantBadgeValue(-1234567890123)).toBe('-1.23e+12');
    expect(formatConstantBadgeValue(9.9e20)).toBe('9.90e+20');
  });

  test('a value already in compact form fits and is left alone', () => {
    expect(formatConstantBadgeValue(1e21)).toBe('1e+21'); // String(1e21) is 5 chars
    expect(formatConstantBadgeValue(1e-7)).toBe('1e-7');
  });

  test('a custom budget is honored', () => {
    expect(formatConstantBadgeValue(12345, { maxChars: 4 })).toBe('1.23e+4');
    expect(formatConstantBadgeValue(12345, { maxChars: 5 })).toBe('12345');
  });

  test('non-scalar and non-finite values return null so the badge line can be omitted', () => {
    expect(formatConstantBadgeValue({ North: 1, South: 2 })).toBeNull(); // subscripted constant
    expect(formatConstantBadgeValue(NaN)).toBeNull();
    expect(formatConstantBadgeValue(Infinity)).toBeNull();
    expect(formatConstantBadgeValue(-Infinity)).toBeNull();
    expect(formatConstantBadgeValue(null)).toBeNull();
    expect(formatConstantBadgeValue(undefined)).toBeNull();
  });
});

// D: simulation compute-time display in Run History's "Run details" panel.
describe('formatDuration', () => {
  test('sub-second values show whole milliseconds', () => {
    expect(formatDuration(900)).toBe('900ms');
    expect(formatDuration(0)).toBe('0ms');
  });

  test('one second and above shows seconds to 1 decimal, dropping a trailing .0', () => {
    expect(formatDuration(2500)).toBe('2.5s');
    expect(formatDuration(3000)).toBe('3s');
  });

  test('missing/invalid values (older saved runs, or a run with no meta) render "—", never "undefinedms"', () => {
    expect(formatDuration(undefined)).toBe('—');
    expect(formatDuration(null)).toBe('—');
    expect(formatDuration(NaN)).toBe('—');
    expect(formatDuration(-5)).toBe('—');
  });
});

describe('formatGoalValue', () => {
  test('plain numbers: commas and magnitude-scaled decimals', () => {
    expect(formatGoalValue(1234567.89)).toBe('1,234,568');
    expect(formatGoalValue(7.25)).toBe('7.3');
    expect(formatGoalValue(0.4)).toBe('0.40');
    expect(formatGoalValue(0.00034)).toBe('0.00034');
    expect(formatGoalValue(-45000)).toBe('-45,000');
  });

  test('appends the variable units, but not dimensionless spellings', () => {
    expect(formatGoalValue(45.2, 'GW')).toBe('45 GW');
    expect(formatGoalValue(12000, 'people')).toBe('12,000 people');
    expect(formatGoalValue(0.25, 'dmnl')).toBe('0.25');
  });

  test('percentages get a % sign', () => {
    expect(formatGoalValue(45.25, '%')).toBe('45%');
    expect(formatGoalValue(4.5, 'percent')).toBe('4.5%');
    expect(formatGoalValue(2, '%/year')).toBe('2.0%/year');
  });

  test('currency gets its symbol, pennies below 100', () => {
    expect(formatGoalValue(1234567.4, 'dollars')).toBe('$1,234,567');
    expect(formatGoalValue(12.5, 'GBP')).toBe('£12.50');
    expect(formatGoalValue(3000, '£/year')).toBe('£3,000/year');
    expect(formatGoalValue(500.4, 'Euros')).toBe('€500');
  });

  test('a dollar amount keeps the model\'s symbol, not the reader\'s prefix', () => {
    // The default 'symbol' display renders USD as "US$" in en-GB and "$US" in
    // fr-FR. The model's own units already say which dollar it is, and the
    // same model must not read differently in a British and an American
    // browser — so the formatter asks for the narrow symbol.
    const text = formatGoalValue(1234567.4, 'USD');
    expect(text).toBe('$1,234,567');
    expect(text).not.toContain('US');
  });

  test('non-numbers show a dash', () => {
    expect(formatGoalValue(null, '%')).toBe('—');
    expect(formatGoalValue(NaN)).toBe('—');
  });
});

describe('formatCompactNumber', () => {
  test('uses k/M/B/T, one decimal on the mantissa, the way the axis does', () => {
    expect(formatCompactNumber(1234)).toBe('1.2k');
    expect(formatCompactNumber(20345678)).toBe('20.3M');
    expect(formatCompactNumber(202281871053)).toBe('202.3B');
    expect(formatCompactNumber(-202281871053)).toBe('-202.3B');
    expect(formatCompactNumber(3e13)).toBe('30T');
  });

  test('below a thousand (and for tiny values) it is unchanged', () => {
    expect(formatCompactNumber(999.5)).toBe('999.5');
    expect(formatCompactNumber(0.004)).toBe('4.0e-3');
    expect(formatCompactNumber(NaN)).toBe('');
  });

  test('the axis tick is the same number', () => {
    expect(formatAxisTick(202281871053)).toBe('202.3B');
    expect(formatAxisTick(1234)).toBe('1.2k');
  });
});

describe('formatMetricNumber — the metric cards', () => {
  test('past a thousand a metric reads compactly, not as an exponent', () => {
    expect(formatMetricNumber(202281871053)).toBe('202.3B');
    expect(formatMetricNumber(20345678)).toBe('20.3M');
    expect(formatMetricNumber(1234)).toBe('1.2k');
  });

  test('below a thousand it keeps its one-decimal, comma-grouped form', () => {
    expect(formatMetricNumber(20)).toBe('20');
    expect(formatMetricNumber(20.25)).toBe('20.3');
    expect(formatMetricNumber(999.6)).toBe('999.6');
    expect(formatMetricNumber(0)).toBe('0');
  });

  test('a caller-supplied precision keeps small-range values distinct', () => {
    expect(formatMetricNumber(0.31, { decimals: 2 })).toBe('0.31');
    expect(formatMetricNumber(0.3, { decimals: 2 })).toBe('0.3'); // trailing zero dropped
    expect(formatMetricNumber(12, { decimals: 1 })).toBe('12');
    expect(formatAxisTick(0.28, { decimals: 2 })).toBe('0.28');
    expect(formatAxisTick(0.3, { decimals: 2 })).toBe('0.30');
  });
});

describe('decimalsForStep / decimalsForRange', () => {
  test('the tick step decides how many decimals the axis needs', () => {
    expect(decimalsForStep(5)).toBe(0);
    expect(decimalsForStep(0.5)).toBe(1);
    expect(decimalsForStep(0.02)).toBe(2);
    expect(decimalsForStep(0.005)).toBe(3);
  });

  test('a narrow range gets the decimals that show its variation; large ranges stay compact', () => {
    expect(decimalsForRange(0.27, 0.34)).toBe(2);
    expect(decimalsForRange(0.301, 0.304)).toBe(4);
    expect(decimalsForRange(10, 15)).toBe(0);
    expect(decimalsForRange(0, 13100)).toBeNull();
    expect(decimalsForRange(0.3, 0.3)).toBe(2);
  });
});

describe('formatTooltipValue — the chart tooltip', () => {
  test('a large value reads on the axis ladder, in its units', () => {
    expect(formatTooltipValue(202281871053, '£/year')).toBe('£202.3B/year');
    expect(formatTooltipValue(20345678, 'people')).toBe('20.3M people');
    expect(formatTooltipValue(1234, 'GW')).toBe('1.2k GW');
  });

  test('a money figure keeps its own symbol and a negative keeps its sign', () => {
    expect(formatTooltipValue(20345678, 'dollars')).toBe('$20.3M');
    expect(formatTooltipValue(-202281871053, '£/year')).toBe('-£202.3B/year');
    expect(formatTooltipValue(202281871053, '£/year')).not.toContain('US');
  });

  test('below a thousand it stays exact, with pennies and percentages', () => {
    expect(formatTooltipValue(500.4, '€')).toBe('€500');
    expect(formatTooltipValue(45.25, '%')).toBe('45%');
    expect(formatTooltipValue(0.4)).toBe('0.40');
  });

  test('a confidence-band pair formats both ends', () => {
    expect(formatTooltipValue([20345678, 40500000], '£')).toBe('£20.3M – £40.5M');
  });
});

describe('formatDt', () => {
  test('rounds a halved step to 3 significant figures', () => {
    expect(formatDt(0.00240384615384615384)).toBe('0.0024');
    expect(formatDt(0.001953125)).toBe('0.00195');
    expect(formatDt(1 / 3)).toBe('0.333');
  });

  test('keeps round steps as typed', () => {
    expect(formatDt(0.25)).toBe('0.25');
    expect(formatDt(0.125)).toBe('0.125');
    expect(formatDt(1)).toBe('1');
  });

  test('very small steps switch to exponential', () => {
    expect(formatDt(0.0000244140625)).toBe('2.44e-5');
  });

  test('non-numbers show a dash', () => {
    expect(formatDt(undefined)).toBe('—');
  });
});
