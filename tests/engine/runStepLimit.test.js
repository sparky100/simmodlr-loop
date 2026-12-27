import { test, expect } from 'vitest';
import { validateModel } from '../../src/engine/validator.js';
import { runModel } from '../../src/engine/integrator.js';
import { MAX_RUN_STEPS, tooManyStepsMessage } from '../../src/engine/runLimits.js';

const model = ed => ({
  stocks: [{ id: 's', name: 'Pool', initialEquation: '1', inflows: [], outflows: [] }],
  flows: [], auxiliaries: [], constants: [], experimentDefaults: ed,
});

test('a run over the step limit is a plain validation error, not a crash', () => {
  const { errors } = validateModel(model({ stopTime: 1e9, dt: 0.001 }));
  const msg = errors.find(e => /steps/.test(e));
  expect(msg).toMatch(/1,000,000,000,000 steps/);
  expect(msg).toMatch(/bigger step|shorter run/i);
});

test('the engine itself refuses it, for paths that skip validation (scenarios, sweeps)', () => {
  expect(() => runModel(model({}), { stopTime: 1e9, dt: 0.001 })).toThrow(/steps.*Loop allows/);
});

test('runs up to the limit are untouched', () => {
  expect(tooManyStepsMessage(0, MAX_RUN_STEPS, 1)).toBeNull();
  expect(tooManyStepsMessage(0, MAX_RUN_STEPS + 1, 1)).not.toBeNull();
  expect(validateModel(model({ stopTime: 100, dt: 0.25 })).errors.filter(e => /steps/.test(e))).toEqual([]);
});
