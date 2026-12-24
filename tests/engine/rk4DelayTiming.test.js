// Under RK4 a delay is advanced by one Euler step per outer step, so it must
// integrate the input as of the START of the step. It used to take the k4
// sub-stage value (time t+dt), which made every delay run one DT short.
import { describe, test, expect } from 'vitest';
import { buildModel } from '../../src/engine/index.js';

function model(equation, method, dt) {
  return {
    id: 'm', name: 'm',
    stocks: [], flows: [], constants: [], tableFunctions: [], causalLinks: [], goals: [], assumptions: [], backingLinks: [],
    auxiliaries: [{ id: 'y', name: 'y', units: 'units', equation }],
    experimentDefaults: { stopTime: 10, dt, timeUnit: 'months', integrationMethod: method },
  };
}
function finalY(equation, method, dt) {
  const y = buildModel(model(equation, method, dt)).run().timeSeries.y;
  return y[y.length - 1];
}

describe('delays under RK4 match Euler timing', () => {
  for (const eq of ['DELAY1(TIME, 1)', 'DELAY3(TIME, 1)', 'SMOOTH(TIME, 1)']) {
    test(`${eq} gives the same result under rk4 and euler`, () => {
      const e = finalY(eq, 'euler', 0.25);
      const r = finalY(eq, 'rk4', 0.25);
      expect(e).toBeCloseTo(9, 3);
      expect(r).toBeCloseTo(e, 9);
    });
  }
});
