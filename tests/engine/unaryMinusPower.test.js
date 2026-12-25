import { describe, test, expect } from 'vitest';
import { validateModel } from '../../src/engine/validator.js';

const model = (equation) => ({
  name: 't', stocks: [], flows: [],
  auxiliaries: [{ id: 'a', name: 'a', equation, units: 'x' }],
  constants: [{ id: 'k', name: 'k', value: 3, units: 'x' }],
});
const warns = (eq) => (validateModel(model(eq)).warnings || []).filter(w => /minus directly before a power/.test(w));

describe('W24 unbracketed minus before a power', () => {
  test('flags -k^2 and 2 * -k^2', () => {
    expect(warns('-k^2')).toHaveLength(1);
    expect(warns('2 * -k^2')).toHaveLength(1);
  });
  test('does not flag brackets, binary minus or a plain power', () => {
    expect(warns('(-k)^2')).toHaveLength(0);
    expect(warns('-(k^2)')).toHaveLength(0);
    expect(warns('5 - k^2')).toHaveLength(0);
    expect(warns('k^2')).toHaveLength(0);
    expect(warns('2^-k')).toHaveLength(0);
  });
});

describe('W25 and W26 step warnings', () => {
  const m = (eq, ed) => ({ ...model(eq), experimentDefaults: ed });
  const w = (mod, re) => (validateModel(mod).warnings || []).filter(x => re.test(x));
  test('W25: stop time that is not a whole number of steps', () => {
    expect(w(m('1', { startTime: 0, stopTime: 1, dt: 0.3 }), /whole number of steps/)).toHaveLength(1);
    expect(w(m('1', { startTime: 0, stopTime: 1, dt: 0.4 }), /ends at 1\.2/)).toHaveLength(1);
    expect(w(m('1', { startTime: 0, stopTime: 1, dt: 0.1 }), /whole number of steps/)).toHaveLength(0);
    expect(w(m('1', { startTime: 0, stopTime: 12, dt: 0.25 }), /whole number of steps/)).toHaveLength(0);
  });
  test('W26: DELAY_FIXED time that is not a whole number of steps', () => {
    const ed = { startTime: 0, stopTime: 10, dt: 0.25 };
    expect(w(m('DELAY_FIXED(TIME, 1.4, 0)', ed), /delay actually used is 1\.5/)).toHaveLength(1);
    expect(w(m('DELAY_FIXED(TIME, 1.5, 0)', ed), /DELAY_FIXED/)).toHaveLength(0);
  });
});

describe('W27: PULSE with a width typed as 0', () => {
  const ed = { startTime: 0, stopTime: 10, dt: 0.25 };
  const w = (eq) => (validateModel({ ...model(eq), experimentDefaults: ed }).warnings || []).filter(x => /PULSE with a width of 0/.test(x));
  test('a literal 0 width warns, also inside a larger expression', () => {
    expect(w('PULSE(50, 5, 0)')).toHaveLength(1);
    expect(w('2 + IF_THEN_ELSE(TIME > 1, PULSE(50, 5, 0), 0)')).toHaveLength(1);
  });
  test('a width held in a variable, or a real width, does not', () => {
    expect(w('PULSE(50, 5, 1)')).toHaveLength(0);
    expect(w('PULSE(50, 5, 0.25)')).toHaveLength(0);
    expect(w('PULSE_TRAIN(50, 5, 1, 4)')).toHaveLength(0);
  });
});
