import { describe, test, expect } from 'vitest';
import { assess, assertModel, runDt } from '../../mcp/src/tools.js';
import { referenceModels } from '../../src/data/referenceModels.js';

const bass = referenceModels.find(m => m.id === 'ref-bass-diffusion');

describe('loop_assess_model', () => {
  test('a real model gets four verdicts, not a score', async () => {
    const text = await assess({ model: bass });
    expect(text).toMatch(/^Assessed "Bass Diffusion"/);
    expect(text).toMatch(/Sound: /);
    expect(text).toMatch(/Robust: /);
    expect(text).toMatch(/Substantiated: /);
    expect(text).toMatch(/Readable: /);
  });

  test('json carries the verdicts and findings as data', async () => {
    const out = JSON.parse(await assess({ model: bass, format: 'json' }));
    expect(out.verdicts.sound.state).toBeTruthy();
    expect(out.verdicts.robust.state).toBeTruthy();
    expect(Array.isArray(out.findings)).toBe(true);
    expect(out.findings.every(f => typeof f.id === 'string' && f.dimension)).toBe(true);
    expect(out.conclusionTest).toBeNull();
  });

  test('the conclusion test moves the unbacked constants, and says how many', async () => {
    // The template's constants are backed by assumptions; strip them so the
    // conclusion test has unbacked constants to move.
    const unbacked = { ...bass, assumptions: [], backingLinks: [] };
    const text = await assess({ model: unbacked, conclusionTest: true });
    expect(text).toMatch(/Moved \d+ of \d+ unbacked constants? by 10%/);
  });

  test('the step-size check halves the step the run used, not just the model\'s own', async () => {
    expect(runDt({ experimentDefaults: { dt: 0.5 } }, {})).toBe(0.5);
    expect(runDt({ experimentDefaults: { dt: 0.5 } }, { dt: 2 })).toBe(2);
    expect(runDt({ experimentDefaults: {} }, {})).toBe(0.25);
  });

  test('a model with errors is not assessed', async () => {
    const text = await assess({ model: { name: 'bad', stocks: [{ id: 's', name: 'S', initialEquation: 'foo' }] } });
    expect(text).toMatch(/error/i);
  });
});

describe('loop_design_review', () => {
  test('is an alias: returns exactly what loop_critique returns, text and JSON', async () => {
    const { designReview, critique } = await import('../../mcp/src/tools.js');
    expect(await designReview({ model: bass })).toBe(await critique({ model: bass }));
    expect(await designReview({ model: bass, format: 'json' })).toBe(await critique({ model: bass, format: 'json' }));
  });
});

describe('loop_critique', () => {
  test('groups findings by the method\'s questions, with ids, loops in charge and checked-and-clear facts', async () => {
    const { critique } = await import('../../mcp/src/tools.js');
    const text = await critique({ model: bass });
    expect(text).toMatch(/^Design review of "Bass Diffusion" against the system dynamics method/);
    for (const title of ['Reference mode', 'Behaviour']) expect(text).toContain(title);
    expect(text).toMatch(/Checked and clear:/);
    expect(text).toMatch(/\[loops:in-charge\]/);
    // Only what was checked is claimed: no limits list, no "nothing found" lines.
    expect(text).not.toMatch(/Not checked:|nothing found/);
    expect(text).toMatch(/Say only what is listed above/);
  });

  test('json carries sections, findings with ids and sections, and the not-checked list', async () => {
    const { critique } = await import('../../mcp/src/tools.js');
    const out = JSON.parse(await critique({ model: bass, format: 'json' }));
    expect(out.sections.map(s => s.key)).toEqual(['purpose', 'boundary', 'reference', 'hypothesis', 'behaviour', 'testing']);
    expect(out.findings.every(f => f.id && f.section)).toBe(true);
    expect(out.notChecked.length).toBeGreaterThan(0);
  });
});

describe('loop_assert_model totals', () => {
  test('passed, failed and unevaluated add up to total when goal assertions are present', async () => {
    const model = {
      ...bass,
      tests: [],
      goals: [{ id: 'g1', label: 'Stays positive', variableId: bass.stocks[0].id, metric: 'always', operator: '>=', target: -1e9 }],
    };
    const out = JSON.parse(await assertModel({ model, format: 'json' }));
    expect(out.total).toBe(1);
    expect(out.passed + out.failed + out.unevaluated).toBe(out.total);
    expect(out.passed).toBe(1);
  });
});
