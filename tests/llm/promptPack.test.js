import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildAIDesignerPrompt, buildPromptPackText } from '../../src/llm/prompts.js';
import { buildInterviewAddonPrompt } from '../../src/llm/interview/promptPackAddon.js';

const EMPTY_ARRAYS_RULE = 'Always return "referenceModes", "evidence", "assumptions", and "backingLinks" as empty arrays';

test('calendar fixing guidance reaches both the in-app designer and exported pack', () => {
  for (const p of [buildAIDesignerPrompt('Model a tariff', {}, []), buildPromptPackText()]) {
    expect(p).toContain('SAMPLE_ON_CHANGE(period_key, input, initial)');
    expect(p).toContain('SAMPLE_IF_TRUE samples at EVERY step');
    expect(p).toContain('a week-long true window does not fix a value once');
  }
});

describe('buildAIDesignerPrompt (in-app Describe tab, no options)', () => {
  test('still instructs the LLM to return backing data fields as empty arrays', () => {
    const p = buildAIDesignerPrompt('Model a bathtub', {}, []);
    expect(p).toContain(EMPTY_ARRAYS_RULE);
  });

  test('does not mention allowing evidence/assumptions to be populated', () => {
    const p = buildAIDesignerPrompt('Model a bathtub', {}, []);
    expect(p).not.toContain('You MAY populate "evidence"');
  });

  test('schema block keeps referenceModes/evidence/assumptions/backingLinks bare', () => {
    const p = buildAIDesignerPrompt('Model a bathtub', {}, []);
    expect(p).toContain('referenceModes: [], evidence: [], assumptions: [], backingLinks: [],');
  });
});

describe('Element kinds', () => {
  test('both the in-app prompt and the exported pack say what belongs in each array and that rates are flows', () => {
    for (const p of [buildAIDesignerPrompt('Model a population', {}, []), buildPromptPackText()]) {
      expect(p).toContain('Element kinds — put each quantity in the array matching what it IS');
      expect(p).toContain('"stocks": amounts that accumulate over time and are measured at a moment');
      expect(p).toContain('"flows": rates per unit of time');
      expect(p).toContain('"auxiliaries": quantities calculated at each step');
      expect(p).toContain('"constants": fixed parameters and assumptions with units');
      expect(p).toContain('A rate that adds to or removes from a quantity over time is a FLOW into or out of its STOCK');
      expect(p).toContain('One concept, one element');
      expect(p).toContain('preserve each existing element\'s kind unless the request changes it');
    }
  });
});

describe('AI provenance', () => {
  test('both prompts ask for a stated/inferred basis on new or changed items and forbid a model-level map', () => {
    for (const p of [buildAIDesignerPrompt('Model a population', {}, []), buildPromptPackText()]) {
      expect(p).toContain('every new or changed stock, flow, auxiliary, constant, table function and causal link must carry a "basis" field');
      expect(p).toContain('never return a "provenance" map');
      expect(p).toContain("basis: 'stated'|'inferred' (new or changed items only)");
      expect(p).toContain("basis: 'stated'|'inferred' (new or changed links only)");
    }
  });
});

describe('Element descriptions', () => {
  test('schema describes flows, subscript ranges and sub-models', () => {
    const p = buildAIDesignerPrompt('Model a bathtub', {}, []);
    expect(p).toContain("flows: [{id, name, units, equation, description, basis: 'stated'|'inferred' (new or changed items only), sourceStockId, destStockId, biflow, subModelId, port, subscripts, exceptEquations}]");
    expect(p).toContain('subscriptRanges: [{id, name, description, elements}]');
    expect(p).toContain('subModels: [{id, name, description, color, headlineVariableId, interface}]');
  });
  test('both generated prompts guide descriptions for all kinds', () => {
    for (const p of [buildAIDesignerPrompt('Model a bathtub', {}, []), buildPromptPackText()]) {
      expect(p).toContain('table function, subscript range and sub-model');
      expect(p).toContain('Keep existing descriptions intact');
    }
  });
});

describe('Boolean & percent-display constants', () => {
  test('constants schema documents isBoolean and displayAsPercent', () => {
    const p = buildAIDesignerPrompt('Model a bathtub', {}, []);
    expect(p).toContain("constants: [{id, name, units, value, min, max, description, basis: 'stated'|'inferred' (new or changed items only), isBoolean, displayAsPercent, elementBounds, elementDescriptions, subModelId, port, subscripts}]");
  });

  test('grammar rules explain how a boolean switch behaves in equations', () => {
    const p = buildAIDesignerPrompt('Model a bathtub', {}, []);
    expect(p).toContain('"isBoolean": true');
    expect(p).toContain('IF_THEN_ELSE("Enable advertising" = 1');
    expect(p).toContain('"displayAsPercent": true');
  });

  test('the exported prompt pack inherits the same schema and grammar', () => {
    const p = buildPromptPackText();
    expect(p).toContain('isBoolean');
    expect(p).toContain('displayAsPercent');
    expect(p).toContain('on/off parameter');
  });
});

describe('download parity and prototyping-first release', () => {
  test('generated Prompt Pack matches the committed downloadable text', () => {
    const committed = readFileSync(new URL('../../PROMPT_PACK.md', import.meta.url), 'utf8');
    expect(committed).toBe(buildPromptPackText());
  });

  test('Prompt Pack does not initiate unsolicited research', () => {
    const prompt = buildPromptPackText();
    expect(prompt).toContain('Prototype freely using the information supplied');
    expect(prompt).toContain('Do not independently browse, gather sources, demand proof');
    expect(prompt).toContain('missing sources are not a reason to refuse a provisional model');
  });
});

describe('buildPromptPackText (external LLM round-trip)', () => {
  test('does not instruct the LLM to always return backing data as empty arrays', () => {
    const p = buildPromptPackText();
    expect(p).not.toContain(EMPTY_ARRAYS_RULE);
  });

  test('allows evidence only with a genuine, non-fabricated source', () => {
    const p = buildPromptPackText();
    expect(p).toContain('You MAY populate "evidence" and "assumptions"');
    expect(p).toContain('NEVER fabricate a citation');
  });

  test('allows assumptions freely, without requiring a source', () => {
    const p = buildPromptPackText();
    expect(p).toContain('these need no source');
  });

  test('allows supplied reference modes without inventing historical data', () => {
    const p = buildPromptPackText();
    expect(p).toContain('Reference modes are optional: preserve supplied trend sketches and observations');
    expect(p).toContain('never invent historical data');
  });

  test('unsupported choices are saved as assumptions, separate from descriptions and chat guesses', () => {
    const p = buildPromptPackText();
    expect(p).toContain('Record unsupported choices as linked assumptions');
    expect(p).toContain('do not leave them only in parameterGuesses');
    expect(p).toContain('rather than repeating an element description');
  });

  test('assumptions are required to have meaningful names in both Describe and the prompt pack', () => {
    const describe = buildAIDesignerPrompt('Model a bathtub', {}, []);
    const pack = buildPromptPackText();
    for (const p of [describe, pack]) {
      expect(p).toContain('Each guess is saved as a named assumption');
      expect(p).toContain('short, readable phrase that works as its name');
    }
    expect(pack).toContain('Give every evidence and assumption record a short, readable name');
    expect(pack).toContain('Never leave "name" blank');
  });

  test('Overview notes and scenario collections are explicitly optional', () => {
    const p = buildPromptPackText();
    expect(p).toContain('notes?: string (Markdown for Overview)');
    expect(p).toContain('scenarios?: [{name, description, overrides:');
    expect(p).toContain('notes, scenarios, tests, goals and referenceModes may be omitted');
  });

  test('schema block documents the real evidence/assumptions/backingLinks shapes', () => {
    const p = buildPromptPackText();
    expect(p).toContain("evidence: [{id, name, type: 'data'|'literature'|'expert_judgment'|'anecdote', description, source, strength, dateCaptured}]");
    expect(p).toContain('assumptions: [{id, name, text, contested, confidence}]');
    expect(p).toContain("backingLinks: [{id, recordType: 'evidence'|'assumption', recordId, targetType: 'stock'|'flow'|'variable'|'causal_link', targetId, element?, aggregate?}]");
  });

  test('intro text warns the user to review sources before trusting them', () => {
    const p = buildPromptPackText();
    expect(p).toContain('review those fields');
  });
});

// ADR-024 — the LLM is told the subModels/subModelId schema and instructed
// to propose groupings for a complex model, matching the same schema/
// instruction on both the in-app prompt and the exported prompt pack (both
// built from buildAIDesignerPrompt, so one check per surface is enough to
// catch a drift between them).
describe('Sub-models (ADR-024)', () => {
  test('schema block documents subModels and each variable kind\'s subModelId', () => {
    const p = buildAIDesignerPrompt('Model a bathtub', {}, []);
    expect(p).toContain('subModels: [{id, name, description, color, headlineVariableId, interface}]');
    expect(p).toContain("stocks: [{id, name, units, initialEquation, nonNegative, description, basis: 'stated'|'inferred' (new or changed items only), subModelId, port, subscripts, exceptEquations}]");
    expect(p).toContain("flows: [{id, name, units, equation, description, basis: 'stated'|'inferred' (new or changed items only), sourceStockId, destStockId, biflow, subModelId, port, subscripts, exceptEquations}]");
    expect(p).toContain("auxiliaries: [{id, name, units, equation, description, basis: 'stated'|'inferred' (new or changed items only), subModelId, port, subscripts, exceptEquations}]");
  });

  test('instructs the LLM to propose sub-model groupings for a complex model, and stay flat for a simple one', () => {
    const p = buildAIDesignerPrompt('Model a bathtub', {}, []);
    expect(p).toContain('more than 15-20 combined stocks/flows/auxiliaries/constants');
    expect(p).toContain('return "subModels" as an empty array');
  });

  test('the exported prompt pack carries the same sub-models schema and instruction', () => {
    const p = buildPromptPackText();
    expect(p).toContain('subModels: [{id, name, description, color, headlineVariableId, interface}]');
    expect(p).toContain('more than 15-20 combined stocks/flows/auxiliaries/constants');
  });

  test('editing an existing model tells the LLM to preserve subModelId as-is unless asked to regroup', () => {
    const p = buildAIDesignerPrompt('Add a new flow', { stocks: [{ id: 's1', name: 'water' }], flows: [], auxiliaries: [], constants: [] }, []);
    expect(p).toContain('preserve it exactly as shown in "Current model" unless the user\'s request specifically asks you to regroup');
  });
});

// AI-prompt coverage audit follow-up: the schema used to show a bare
// "tableFunctions: []" with zero field/shape guidance anywhere in the
// prompt — the LLM had no way to know how to define one.
describe('Table functions', () => {
  test('schema documents the full field list, not a bare empty array', () => {
    const p = buildAIDesignerPrompt('Model a bathtub', {}, []);
    expect(p).toContain("tableFunctions: [{id, name, inputVariableId, outputUnits, interpolation, extrapolation, description, basis: 'stated'|'inferred' (new or changed items only), xyData: [{x, y}], subscripts?, exceptTables?}]");
  });

  test('grammar explains LOOKUP(tableName, x) references a table function by name, quoted when it has spaces', () => {
    const p = buildAIDesignerPrompt('Model a bathtub', {}, []);
    expect(p).toContain('LOOKUP(tableName, x) looks up x in a table function');
    expect(p).toContain('"name" field written like any other name');
    expect(p).toContain('never its "id"');
  });

  test('grammar documents the LOOKUP(tableName, TIME) time-varying-driver idiom', () => {
    const p = buildAIDesignerPrompt('Model a bathtub', {}, []);
    expect(p).toContain('LOOKUP("Ambient temperature", TIME)');
    expect(p).toContain('"inputVariableId" null');
  });

  test('CRITICAL RULES cover interpolation/extrapolation options and the minimum-2-points/increasing-x requirement', () => {
    const p = buildAIDesignerPrompt('Model a bathtub', {}, []);
    expect(p).toContain('"interpolation" is\n  "linear" (default) or "discrete" (step function)');
    expect(p).toContain('"extrapolation" is "clamp" (default');
    expect(p).toContain('at least 2 points, each {x, y}, with x values strictly increasing');
  });

  test('the exported prompt pack inherits the same table-function schema and rules', () => {
    const p = buildPromptPackText();
    expect(p).toContain("tableFunctions: [{id, name, inputVariableId, outputUnits, interpolation, extrapolation, description, basis: 'stated'|'inferred' (new or changed items only), xyData: [{x, y}], subscripts?, exceptTables?}]");
    expect(p).toContain('LOOKUP("Ambient temperature", TIME)');
  });
});

// AI-prompt coverage audit follow-up: subscriptRanges/subscripts/
// exceptEquations were entirely absent from the schema, the grammar, and
// even the currentModelJson passthrough shown when editing an existing
// model — so an existing model's subscripted structure wasn't shown to the
// LLM at all, let alone authorable.
describe('Subscripts', () => {
  test('schema documents subscriptRanges and each variable kind\'s subscripts/exceptEquations', () => {
    const p = buildAIDesignerPrompt('Model a bathtub', {}, []);
    expect(p).toContain('subscriptRanges: [{id, name, description, elements}]');
    expect(p).toContain("stocks: [{id, name, units, initialEquation, nonNegative, description, basis: 'stated'|'inferred' (new or changed items only), subModelId, port, subscripts, exceptEquations}]");
    expect(p).toContain("flows: [{id, name, units, equation, description, basis: 'stated'|'inferred' (new or changed items only), sourceStockId, destStockId, biflow, subModelId, port, subscripts, exceptEquations}]");
    expect(p).toContain("auxiliaries: [{id, name, units, equation, description, basis: 'stated'|'inferred' (new or changed items only), subModelId, port, subscripts, exceptEquations}]");
    // Constants get "subscripts" but not "exceptEquations" -- their
    // per-element data lives in "value" itself (see CRITICAL RULES).
    expect(p).toContain("constants: [{id, name, units, value, min, max, description, basis: 'stated'|'inferred' (new or changed items only), isBoolean, displayAsPercent, elementBounds, elementDescriptions, subModelId, port, subscripts}]");
  });

  test('grammar documents Var[Element] indexing and the bare-reference/aggregation rules', () => {
    const p = buildAIDesignerPrompt('Model a bathtub', {}, []);
    expect(p).toContain('Var[Element]');
    expect(p).toContain('Var[ElementA, ElementB]');
    expect(p).toContain('SUM(Var), MEAN(Var), VMAX(Var), VMIN(Var)');
  });

  test('CRITICAL RULES explain apply-to-all equations, exceptEquations override keys, and the constant value map', () => {
    const p = buildAIDesignerPrompt('Model a bathtub', {}, []);
    expect(p).toContain('stays ONE string applied to every element ("apply to\n  all")');
    expect(p).toContain('"exceptEquations": an object keyed by that element\'s name');
    expect(p).toContain('A subscripted CONSTANT has no equation');
    expect(p).toContain('value: {"East": 100, "West": 80} instead of a bare number');
  });

  test('editing an existing model with subscriptRanges shows them in the current-model JSON, not just the schema', () => {
    const model = {
      stocks: [{ id: 's1', name: 'inventory', subscripts: ['region'] }],
      flows: [], auxiliaries: [], constants: [],
      subscriptRanges: [{ id: 'region', name: 'Region', elements: ['East', 'West'] }],
    };
    const p = buildAIDesignerPrompt('Add a new flow', model, []);
    expect(p).toContain('"subscriptRanges"');
    expect(p).toContain('"East"');
    expect(p).toContain('"West"');
  });

  test('editing rules tell the LLM to preserve subscripts/exceptEquations/subscriptRanges unless asked to change them', () => {
    const p = buildAIDesignerPrompt('Add a new flow', { stocks: [{ id: 's1', name: 'water' }], flows: [], auxiliaries: [], constants: [] }, []);
    expect(p).toContain('Likewise preserve each variable\'s existing "subscripts"/"exceptEquations" and the model\'s "subscriptRanges" exactly as shown');
  });

  test('the exported prompt pack inherits the same subscripts schema, grammar, and rules', () => {
    const p = buildPromptPackText();
    expect(p).toContain('subscriptRanges: [{id, name, description, elements}]');
    expect(p).toContain('Var[Element]');
    expect(p).toContain('A subscripted CONSTANT has no equation');
  });
});

// AI-prompt coverage audit follow-up: experimentDefaults only documented
// {stopTime, dt, integrationMethod, warmupPeriod, seed, stochasticTerms,
// outputVariables} -- missing startTime, timeUnit, startDate (calendar
// mode), savePer, and hiddenSliderParams, all real UI-editable fields.
describe('experimentDefaults', () => {
  test('schema documents the full field list', () => {
    const p = buildAIDesignerPrompt('Model a bathtub', {}, []);
    expect(p).toContain('experimentDefaults: {startTime, stopTime, dt, savePer, integrationMethod, timeUnit, startDate, warmupPeriod, seed: null, stochasticTerms: false, outputVariables: [], hiddenSliderParams: [], stopWhen: null}');
  });

  test('CRITICAL RULES explain startTime/stopTime bounds and dt', () => {
    const p = buildAIDesignerPrompt('Model a bathtub', {}, []);
    expect(p).toContain('startTime must be less than stopTime');
    expect(p).toContain('omit to default to 0.25');
  });

  test('CRITICAL RULES explain timeUnit options and that calendar mode needs startDate + a real timeUnit together', () => {
    const p = buildAIDesignerPrompt('Model a bathtub', {}, []);
    expect(p).toContain('"unitless" (default), "seconds", "days", "weeks",\n  "months", "quarters", "years"');
    expect(p).toContain('ONLY takes effect together with a non-"unitless" "timeUnit"');
  });

  test('CRITICAL RULES explain savePer must be a positive whole multiple of dt', () => {
    const p = buildAIDesignerPrompt('Model a bathtub', {}, []);
    expect(p).toContain('must be a positive whole multiple of "dt"');
  });

  test('CRITICAL RULES say to omit warmupPeriod/seed/stochasticTerms/hiddenSliderParams unless specifically asked for', () => {
    const p = buildAIDesignerPrompt('Model a bathtub', {}, []);
    expect(p).toContain('Omit "warmupPeriod", "seed", "stochasticTerms", and "hiddenSliderParams" unless the user\'s request');
  });

  test('the exported prompt pack inherits the full experimentDefaults schema and rules', () => {
    const p = buildPromptPackText();
    expect(p).toContain('experimentDefaults: {startTime, stopTime, dt, savePer, integrationMethod, timeUnit, startDate, warmupPeriod, seed: null, stochasticTerms: false, outputVariables: [], hiddenSliderParams: [], stopWhen: null}');
    expect(p).toContain('startTime must be less than stopTime');
  });
});

describe('Feedback-loop and units rules', () => {
  test('in-app prompt tells the LLM every feedback loop must pass through a stock and that SMOOTH/DELAY do not break one', () => {
    const p = buildAIDesignerPrompt('Model an oil market', {}, []);
    expect(p).toContain('Every feedback loop must pass through a stock');
    expect(p).toContain('do NOT break such a loop in this engine');
  });

  test('the exported prompt pack carries the same loop rule and units-spelling rule', () => {
    const p = buildPromptPackText();
    expect(p).toContain('Every feedback loop must pass through a stock');
    expect(p).toContain('spell each unit identically everywhere');
  });
});

// The formula-shape and description rules. The shape rule states the test
// (depth, not length) and illustrates it with the tariff steps; the MCP's
// handed-over example is built from those same steps, so an assistant meets
// the rule twice — once in prose, once in a model it can copy.
describe('Formula shape and descriptions', () => {
  test('in-app prompt says depth, not length, is the test, and not to split a flat sum', () => {
    const p = buildAIDesignerPrompt('Model a tariff', {}, []);
    expect(p).toContain('Formula shape: give a nested sub-calculation its own named variable');
    expect(p).toContain('Depth is the test, not length');
    expect(p).toContain('Do not split a flat sum just because it is long');
  });

  test('the rule illustrates the same named steps the handed-over example uses', () => {
    const p = buildAIDesignerPrompt('Model a tariff', {}, []);
    for (const name of ['"Blended energy"', '"Energy cost"', '"Volume after losses"', '"Unit rate"']) {
      expect(p).toContain(name);
    }
  });

  test('in-app prompt requires a one-line identity description, not a restatement', () => {
    const p = buildAIDesignerPrompt('Model a tariff', {}, []);
    expect(p).toContain('saying what it IS');
    expect(p).toContain('Not "Used in unit rate"');
  });

  test('the exported prompt pack carries both rules', () => {
    const p = buildPromptPackText();
    expect(p).toContain('Depth is the test, not length');
    expect(p).toContain('saying what it IS');
  });
});

describe('Batch 3: output sections and model credibility', () => {
  test('new models may author output sections, but the in-app edit workflow preserves existing sections', () => {
    const fresh = buildAIDesignerPrompt('Model a supplier', {}, []);
    const edit = buildAIDesignerPrompt('Update a rate', {
      stocks: [{ id: 's1', name: 'customers' }], flows: [], auxiliaries: [], constants: [],
      outputGroups: [{ id: 'g1', name: 'Key outputs', variableIds: ['s1'] }],
    }, []);
    expect(fresh).toContain('For a NEW model, add outputGroups only');
    expect(fresh).not.toContain('For Describe edits of an existing model');
    expect(edit).toContain('For Describe edits of an existing model, do NOT author or change outputGroups');
    expect(edit).toContain('the app restores the existing sections');
    expect(edit).toContain('"backingLinks", "tests", and "outputGroups" data not shown');
    expect(edit).not.toContain('For a NEW model, add outputGroups only');
  });

  test('generation and exported pack distinguish credibility from validation', () => {
    for (const prompt of [buildAIDesignerPrompt('Model a supplier', {}, []), buildPromptPackText()]) {
      expect(prompt).toContain('a syntactically valid equation or successful simulation does not establish');
      expect(prompt).toContain('list unverified parameter, unit and structural choices in "parameterGuesses"');
      expect(prompt).toContain('Prefer the simplest structure');
    }
    expect(buildPromptPackText()).toContain('For a NEW model, add outputGroups only');
  });
});

describe('Element naming', () => {
  test('both prompts state one human-readable naming convention for every element kind', () => {
    for (const p of [buildAIDesignerPrompt('Model a population', {}, []), buildPromptPackText()]) {
      expect(p).toContain('Element naming — one consistent convention for every stock, flow, auxiliary, constant, table function, subscript range and sub-model');
      expect(p).toContain('short, human-readable names in sentence case with ordinary words separated by single spaces');
      expect(p).toContain('Never use snake_case, camelCase, underscores, type prefixes');
      expect(p).toContain('"Injury status"');
      expect(p).toContain('"Base loss fraction"');
      expect(p).toContain('preserve every existing element\'s "name" and capitalisation verbatim');
      expect(p).toContain('match that model\'s prevailing naming style');
    }
  });

  test('the old snake_case default and type-prefix advice is gone', () => {
    for (const p of [buildAIDesignerPrompt('Model a population', {}, []), buildPromptPackText()]) {
      expect(p).not.toContain('use simple descriptive names like "prey", "predator", "contact_rate"');
      expect(p).not.toContain('Do NOT use prefixes like "stock_"');
      expect(p).toContain('a name with spaces or other characters is written in double quotes exactly as defined');
      expect(p).toContain('"Injury status"');
    }
  });

  test('equation examples use quoted spaced names consistently', () => {
    for (const p of [buildAIDesignerPrompt('Model a population', {}, []), buildPromptPackText()]) {
      expect(p).toContain('Write "Population" * "Birth rate", not "Population" * 0.03');
      expect(p).toContain('"Trainees" / "Training time" gives "-" from "Training time"');
    }
  });
});

describe('Interview-first Prompt Pack add-on', () => {
  test('sits after the model-generation prompt and is separate from it', () => {
    const pack = buildPromptPackText();
    const addon = buildInterviewAddonPrompt();
    expect(pack).toContain(addon);
    expect(pack.indexOf('# Optional: Interview-first add-on')).toBeGreaterThan(pack.indexOf('Required schema:'));
    expect(pack).toContain('Do not paste it together with the model-generation prompt');
    expect(pack).toContain('Formalise the confirmed conceptual draft above.');
    expect(buildAIDesignerPrompt('Model a bathtub', {}, [])).not.toContain('Optional: Interview-first add-on');
    expect(buildAIDesignerPrompt('Model a bathtub', {}, [])).not.toContain('Picture so far');
  });

  test('teaches the conceptual interview without formal stock/flow demands', () => {
    const addon = buildInterviewAddonPrompt();
    expect(addon).toContain('Ask ONE question per turn');
    expect(addon).toContain('Do NOT ask "is this a stock or a flow?"');
    expect(addon).toContain('accumulates');
    expect(addon).toContain('rate');
    expect(addon).toContain('outside');
    expect(addon).toContain('factor');
    expect(addon).toContain('Reference mode first');
    expect(addon).toContain('Causal mapping');
    expect(addon).toContain('Structural / iceberg');
    expect(addon).toContain('inside / outside / left out');
    expect(addon).toContain('dynamic hypothesis');
    expect(addon).toContain('"stated"');
    expect(addon).toContain('"inferred"');
  });

  test('presents the picture back and hands off to formalisation only after confirmation', () => {
    const addon = buildInterviewAddonPrompt();
    expect(addon).toContain('What to show after every turn');
    expect(addon).toContain('**Restatement**');
    expect(addon).toContain('**Picture so far**');
    expect(addon).toContain('**Causal links:**');
    expect(addon).toContain('**Loops:**');
    expect(addon).toContain('Things to check');
    expect(addon).toContain('**Next question**');
    expect(addon).toContain('Confirmed conceptual draft');
    expect(addon).toContain('When the person confirms the conceptual picture');
    expect(addon).toContain('Formalise the confirmed conceptual draft above.');
    expect(addon).toContain('parameterGuesses');
    expect(addon).toContain('Do not generate a Loop model JSON during the interview.');
  });
});

describe('PROMPT_PACK.md freshness', () => {
  test('the committed PROMPT_PACK.md matches what the in-app download produces (run `npm run prompt-pack` if this fails)', () => {
    const committed = readFileSync(new URL('../../PROMPT_PACK.md', import.meta.url), 'utf8');
    expect(committed).toBe(buildPromptPackText());
  });
});


test('loop naming guidance curates mechanisms and proposes explicit validated changes',()=>{
 const prompt=buildAIDesignerPrompt('Name useful feedback mechanisms',{stocks:[{id:'s',name:'Inventory'}],loopNames:{verified:'Author name'}});
 expect(prompt).toContain('loopNameChanges:');
 expect(prompt).toContain('rather than naming every structural cycle');
 expect(prompt).toContain('Author name');
 expect(prompt).toContain('Never invent stable IDs');
});

describe('good-model guidance', () => {
  test('pack and in-app Describe both say what a good model looks like', () => {
    for (const p of [buildAIDesignerPrompt('Model a bathtub', {}, []), buildPromptPackText()]) {
      expect(p).toContain('What a good model looks like');
      expect(p).toContain('first-order');
      expect(p).toContain('Avoid on/off switches');
      expect(p).toContain('Give "min" and "max"');
    }
  });
  test('only the pack, which may write notes and tests, points at them', () => {
    expect(buildPromptPackText()).toContain('in "notes", state the question');
    const describe = buildAIDesignerPrompt('Model a bathtub', {}, []);
    expect(describe).not.toContain('in "notes", state the question');
    expect(describe).toContain('make the "description" say');
    expect(describe).not.toContain('"tests" entry');
  });
  test('the condition example is no longer an on/off feedback switch', () => {
    expect(buildPromptPackText()).not.toContain('IF_THEN_ELSE(temperature < setpoint, max_heating_rate, 0)');
  });
});

describe('internal prompts', () => {
  test('modelSummary carries an abridged notes extract', async () => {
    const { modelSummary } = await import('../../src/llm/prompts.js');
    const text = modelSummary({ name: 'M', notes: '# Question\n\nHow fast does it **saturate**?' });
    expect(text).toContain('Notes (the modeller');
    expect(text).toContain('How fast does it saturate?');
  });
  test('every interview strategy asks about scope and horizon', async () => {
    const { scopeAndHorizonInstructions } = await import('../../src/llm/interview/sharedInstructions.js');
    for (const f of ['causalMapping', 'referenceModeFirst', 'structuralIceberg']) {
      const mod = await import(`../../src/llm/interview/strategies/${f}.js`);
      expect(mod.buildTurnPrompt({}, 'hello')).toContain(scopeAndHorizonInstructions());
    }
  });
});

describe('shared rules reach every surface', () => {
  const describePrompt = buildAIDesignerPrompt('x', {}, []);
  const pack = buildPromptPackText();
  test('quoted names, a real timeUnit, delays and the equilibrium start are in Describe and the pack', () => {
    for (const text of [describePrompt, pack]) {
      expect(text).toContain('a name with spaces or other characters is written in double quotes');
      expect(text).toContain('Set a real unit whenever durations');
      expect(text).not.toContain('only set a real unit when');
      expect(text).toContain('Delays: where a real lag exists');
      expect(text).toContain('Start in equilibrium');
    }
  });
});
