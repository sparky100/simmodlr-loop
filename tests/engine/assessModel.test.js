import { describe, test, expect } from 'vitest';
import { assessModel, stateWords } from '../../src/engine/assessModel.js';

// A model that should come out clean: units everywhere, every flow connected,
// the one auxiliary used, and a description on everything.
function base(overrides = {}) {
  return {
    stocks: [{ id: 's', name: 'stock', units: 'units', initialEquation: '10', description: 'A stock.' }],
    flows: [
      { id: 'fin', name: 'inflow', units: 'units/month', equation: 'rate', destStockId: 's', description: 'Fills it.' },
      { id: 'fout', name: 'outflow', units: 'units/month', equation: 'stock * loss', sourceStockId: 's', description: 'Drains it.' },
    ],
    auxiliaries: [{ id: 'a', name: 'rate', units: 'units/month', equation: 'constant_one', description: 'The inflow rate.' }],
    constants: [
      { id: 'c1', name: 'constant_one', units: 'units/month', value: 1, description: 'One unit per month.' },
      { id: 'c2', name: 'loss', units: '1/month', value: 0.1, description: 'The loss fraction.' },
    ],
    goals: [], causalLinks: [], backingLinks: [],
    experimentDefaults: { startTime: 0, stopTime: 12, dt: 1, timeUnit: 'months', outputVariables: ['s'] },
    ...overrides,
  };
}

const run = (values, { axis, warnings = [], extra = {} } = {}) => ({
  timeAxis: axis || values.map((_, i) => i),
  timeSeries: { s: values, ...extra },
  warnings,
});

// Four records backing the four backable elements — with the assumption rows
// present, so the backing links resolve (W10) and nothing is orphaned (W14).
function backing() {
  const assumptions = ['as1', 'as2', 'as3', 'as4'].map(id => ({
    id, text: 'An assumption behind this element.', contested: false, confidence: 0.5,
  }));
  const backingLinks = [
    { id: 'b1', recordType: 'assumption', recordId: 'as1', targetType: 'stock', targetId: 's' },
    { id: 'b2', recordType: 'assumption', recordId: 'as2', targetType: 'variable', targetId: 'a' },
    { id: 'b3', recordType: 'assumption', recordId: 'as3', targetType: 'flow', targetId: 'fin' },
    { id: 'b4', recordType: 'assumption', recordId: 'as4', targetType: 'flow', targetId: 'fout' },
  ];
  return { assumptions, backingLinks };
}

describe('sound', () => {
  test('a clean model holds up', () => {
    const { verdicts } = assessModel(base());
    expect(verdicts.sound.state).toBe('good');
    expect(verdicts.sound.headline).toMatch(/coherent units/);
  });

  test('an error is a problem, and names the error as a finding', () => {
    const model = base({ auxiliaries: [{ id: 'a', name: 'rate', units: 'units/month', equation: 'nope' }] });
    const { verdicts, findings } = assessModel(model);
    expect(verdicts.sound.state).toBe('problem');
    expect(verdicts.sound.headline).toMatch(/Cannot run/);
    expect(findings.some(f => f.dimension === 'sound' && /nope/.test(f.message))).toBe(true);
  });

  test('a structural warning is worth a look, not a failure', () => {
    const model = base({
      auxiliaries: [...base().auxiliaries, { id: 'a2', name: 'spare', units: 'units/month', equation: '1', description: 'Unused.' }],
    });
    const { verdicts } = assessModel(model);
    expect(verdicts.sound.state).toBe('attention');
    expect(verdicts.sound.detail.structure).toBeGreaterThan(0);
  });

  test('the warnings a headline counts are listed as findings, grouped, and advisory', () => {
    const model = base({
      auxiliaries: [...base().auxiliaries, { id: 'a2', name: 'spare', units: 'units/month', equation: '1', description: 'Unused.' }],
    });
    const { verdicts, findings } = assessModel(model);
    const sound = verdicts.sound.findings;
    expect(sound.length).toBe(verdicts.sound.detail.units + verdicts.sound.detail.structure + verdicts.sound.detail.simulation);
    expect(sound.every(f => f.dimension === 'sound' && f.severity === 'advisory' && f.detail.group)).toBe(true);
    expect(sound.some(f => /spare/.test(f.message) && f.detail.group === 'Structure & orphans')).toBe(true);
    expect(findings).toEqual(expect.arrayContaining(sound));
  });
});

describe('robust', () => {
  test('without a run it is "not checked", never a pass', () => {
    const { verdicts } = assessModel(base());
    expect(verdicts.robust.state).toBe('unknown');
    expect(stateWords(verdicts.robust.state)).toBe('not checked');
  });

  test('non-finite values are a problem', () => {
    const { verdicts } = assessModel(base(), { result: run([10, NaN, 8]) });
    expect(verdicts.robust.state).toBe('problem');
    expect(verdicts.robust.headline).toMatch(/NaN or Infinity/);
  });

  test('a clamped stock is worth a look', () => {
    const { verdicts } = assessModel(base(), {
      result: run([10, 0, 0], { warnings: ['stock stock was held at zero by the non-negative clamp'] }),
    });
    expect(verdicts.robust.state).toBe('attention');
    expect(verdicts.robust.findings.some(f => f.id === 'robust:clamp')).toBe(true);
  });

  test('a clamped one-way flow is named as a flow, not a stock', () => {
    const { verdicts } = assessModel(base(), {
      result: run([10, 9, 8], { warnings: ["Flow 'inflow' computed a negative rate and was clamped at zero — it is one-way (uniflow). Mark it two-way (biflow) if reverse flow is intended."] }),
    });
    const finding = verdicts.robust.findings.find(f => f.id === 'robust:clamp');
    expect(finding.message).toMatch(/^One-way flow 'inflow' computed a negative rate/);
    expect(finding.message).not.toMatch(/stock/i);
  });

  test('a half-step run that cannot be compared says so', () => {
    const { verdicts } = assessModel(base(), { result: run([10, 9, 8]), halvedResult: run([10, 9, 8], { axis: [0, 0.7, 1.4] }) });
    expect(verdicts.robust.headline).toMatch(/could not be compared: its saved times do not line up/);
  });

  test('a clean run holds up', () => {
    const { verdicts } = assessModel(base(), { result: run([10, 9, 8]) });
    expect(verdicts.robust.state).toBe('good');
  });

  test('halving DT and moving materially is worth a look', () => {
    const baseRun = run([1000, 1000, 1000]);
    const halvedRun = run([1000, 1000, 1300]);
    const { verdicts } = assessModel(base(), { result: baseRun, halvedResult: halvedRun });
    expect(verdicts.robust.state).toBe('attention');
    const finding = verdicts.robust.findings.find(f => f.id === 'robust:dt-convergence');
    expect(finding).toBeTruthy();
    expect(finding.message).toMatch(/sensitive to the step size/);
  });

  test('halving DT and agreeing holds up, and says it checked', () => {
    const { verdicts } = assessModel(base(), { result: run([10, 9, 8]), halvedResult: run([10, 9, 8]) });
    expect(verdicts.robust.state).toBe('good');
    expect(verdicts.robust.headline).toMatch(/halving DT/);
  });

  test('an oscillation that is gone at half the step is reported as an artefact', () => {
    const axis = Array.from({ length: 40 }, (_, i) => i * 0.25);
    const oscillating = run(Array.from({ length: 40 }, (_, i) => (i % 2 ? 2 : 1)), { axis });
    const halved = run(Array.from({ length: 40 }, () => 1.5), { axis });
    const { verdicts } = assessModel(base(), { result: oscillating, halvedResult: halved });
    const finding = verdicts.robust.findings.find(f => f.id.startsWith('robust:oscillation:'));
    expect(finding).toBeTruthy();
    expect(finding.message).toMatch(/does not oscillate at half the step/);
    expect(finding.message).toMatch(/months/);
  });

  test('a data-driven oscillation that survives halving is not reported', () => {
    // Rises and falls through a cohort wave, the same at both steps: a
    // genuine oscillation, not an artefact of DT.
    const axis = Array.from({ length: 40 }, (_, i) => i * 0.25);
    const wave = Array.from({ length: 40 }, (_, i) => 10 + Math.sin((2 * Math.PI * i) / 8));
    const { verdicts } = assessModel(base(), { result: run(wave, { axis }), halvedResult: run(wave, { axis }) });
    expect(verdicts.robust.findings.some(f => f.id.startsWith('robust:oscillation:'))).toBe(false);
  });
});

describe('substantiated', () => {
  test('a model with nothing behind it is worth a look', () => {
    const { verdicts } = assessModel(base());
    expect(verdicts.substantiated.state).toBe('attention');
    expect(verdicts.substantiated.findings.some(f => f.id === 'substantiated:coverage')).toBe(true);
  });

  test('backed elements make it hold up', () => {
    const { verdicts } = assessModel(base({ ...backing() }));
    expect(verdicts.substantiated.state).toBe('good');
  });

  test('a missed goal is not evidence, so it does not move Substantiated', () => {
    const model = base({
      ...backing(),
      goals: [{ id: 'g1', label: 'Stay under ten', variableId: 's', metric: 'stock final value', operator: '<', target: 5 }],
    });
    const { verdicts } = assessModel(model, { result: run([10, 9, 8]) });
    expect(verdicts.substantiated.state).toBe('good');
    expect(verdicts.substantiated.findings.some(f => /goal/.test(f.id))).toBe(false);
  });

  test('unbacked constants count against coverage', () => {
    const model = base({ backingLinks: [] });
    const { verdicts } = assessModel(model, { result: run([10, 9, 8]) });
    expect(verdicts.substantiated.findings.map(f => f.id)).toContain('substantiated:coverage');
    expect(verdicts.substantiated.detail.coverage.total).toBeGreaterThan(4);
  });

  test('without attached data the headline says the fit is not checked', () => {
    const { verdicts } = assessModel(base(backing()), { result: run([10, 9, 8]) });
    expect(verdicts.substantiated.state).toBe('good');
    expect(verdicts.substantiated.headline).toMatch(/fit is not checked/);
    expect(verdicts.substantiated.headline).not.toMatch(/holds up|against its goals/);
  });
});

describe('readable', () => {
  test('a deep formula is worth a look', () => {
    const model = base({
      constants: [...base().constants, ...['a', 'b', 'c', 'd', 'e', 'f'].map(n => ({ id: `x${n}`, name: n, units: 'units', value: 1, description: 'A constant.' }))],
      auxiliaries: [...base().auxiliaries, {
        id: 'deep', name: 'deep', units: 'units', equation: '(a + b) * (c + d * (e + f))', description: 'A value.',
      }],
    });
    const { verdicts } = assessModel(model);
    expect(verdicts.readable.state).toBe('attention');
    expect(verdicts.readable.headline).toBe("1 formula nests more than 3 blocks deep ('deep').");
  });

  test('the headline names formulas that nest too deep and variables that only restate another', () => {
    const model = base({
      constants: [...base().constants, ...['a', 'b', 'c', 'd', 'e', 'f'].map(n => ({ id: `x${n}`, name: n, units: 'units', value: 1, description: 'A constant.' }))],
      auxiliaries: [...base().auxiliaries,
        { id: 'deep', name: 'deep', units: 'units', equation: '(a + b) * (c + d * (e + f))', description: 'A value.' },
        { id: 'copy', name: 'copy', units: 'units', equation: 'a' },
      ],
    });
    const { verdicts } = assessModel(model);
    expect(verdicts.readable.headline).toMatch(/^1 formula nests more than 3 blocks deep \('deep'\); 1 variable only restates another \('copy'\)/);
    expect(verdicts.readable.findings).toHaveLength(2);
  });

  test('a tidy model holds up', () => {
    const { verdicts } = assessModel(base());
    expect(verdicts.readable.state).toBe('good');
  });
});

describe('headlines summarise, they do not repeat', () => {
  test('no verdict headline is its first finding', () => {
    const substantive = assessModel(base());
    expect(substantive.verdicts.substantiated.findings.length).toBeGreaterThan(0);
    expect(substantive.verdicts.substantiated.headline).not.toBe(substantive.verdicts.substantiated.findings[0].message);

    const clamped = assessModel(base(), {
      result: run([10, 0, 0], { warnings: ['stock stock was held at zero by the non-negative clamp'] }),
    });
    expect(clamped.verdicts.robust.headline).toMatch(/a value held at zero/);
    expect(clamped.verdicts.robust.headline).not.toBe(clamped.verdicts.robust.findings[0].message);
  });

  test('the readable headline leaves out coverage when everything is described', () => {
    const model = base({
      constants: [
        ...base().constants,
        ...['a', 'b', 'c', 'd', 'e', 'f'].map(n => ({ id: `x${n}`, name: n, units: 'units', value: 1, description: 'A constant.' })),
      ],
      auxiliaries: [...base().auxiliaries, {
        id: 'deep', name: 'deep', units: 'units', equation: '(a + b) * (c + d * (e + f))', description: 'A value.',
      }],
    });
    const { verdicts } = assessModel(model);
    expect(verdicts.readable.headline).toBe("1 formula nests more than 3 blocks deep ('deep').");
    expect(verdicts.readable.headline).not.toMatch(/have a description/);
  });

  test('the evidence warning names one, not just a count', () => {
    const model = base({
      backingLinks: [{ id: 'b', recordType: 'assumption', recordId: 'missing', targetType: 'stock', targetId: 's' }],
    });
    const finding = assessModel(model).verdicts.substantiated.findings
      .find(f => f.id === 'substantiated:evidence-warnings');
    expect(finding).toBeTruthy();
    expect(finding.message).toMatch(/e\.g\. "/);
  });
});

describe('shape of the result', () => {
  test('an empty model is not assessed at all', () => {
    const { verdicts, findings } = assessModel({ stocks: [], flows: [], auxiliaries: [], constants: [] });
    expect(Object.values(verdicts).every(v => v.state === 'unknown')).toBe(true);
    expect(findings).toEqual([]);
  });

  test('every finding uses the shared shape and carries its dimension', () => {
    const model = base({ auxiliaries: [{ id: 'a', name: 'rate', units: 'units/month', equation: 'nope' }] });
    const { findings } = assessModel(model, { result: run([10, NaN]) });
    expect(findings.length).toBeGreaterThan(0);
    for (const f of findings) {
      expect(typeof f.id).toBe('string');
      expect(f.id.includes(':')).toBe(true);
      expect(['sound', 'robust', 'substantiated', 'readable']).toContain(f.dimension);
      expect(typeof f.message).toBe('string');
    }
  });

  test('stateWords never calls an unchecked verdict a pass', () => {
    expect(stateWords('unknown')).toBe('not checked');
    expect(stateWords('good')).toBe('holds up');
  });
});
