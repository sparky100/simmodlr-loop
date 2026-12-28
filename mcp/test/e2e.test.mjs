// End-to-end: starts the BUNDLED server (dist/loop-mcp.mjs) exactly as a
// desktop client would, and drives it over MCP stdio with the SDK's client.
// Run with `npm test` in mcp/ (builds first).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { referenceModels } from '../../src/data/referenceModels.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const server = path.join(here, '..', 'dist', 'loop-mcp.mjs');
const bass = referenceModels.find(m => m.id === 'ref-bass-diffusion');
const walkthrough = referenceModels.find(m => m.id === 'ref-fit-to-data-walkthrough');

let folder;
let client;

before(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'loop-mcp-'));
  client = new Client({ name: 'e2e', version: '1.0.0' });
  // The update check is off here (it would reach the real site); the test
  // at the end runs one against a local stand-in.
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [server, '--folder', folder, '--no-update-check'], env: { ...process.env, LOOP_MCP_NO_BROWSER: '1', TMPDIR: folder, TMP: folder, TEMP: folder }, stderr: 'ignore' }));
});

after(async () => {
  await client?.close();
  await rm(folder, { recursive: true, force: true });
});

const call = async (name, args = {}) => {
  const res = await client.callTool({ name, arguments: args });
  return { text: res.content.map(c => c.text).join('\n'), isError: !!res.isError };
};

test('lists the twenty-nine tools and the build_model prompt, with workflow instructions', async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name).sort(), [
    'loop_assert_model', 'loop_calibrate', 'loop_check_approach', 'loop_check_fit', 'loop_check_step_size', 'loop_check_units', 'loop_compare_scenarios', 'loop_diff_models', 'loop_document',
    'loop_edit_model', 'loop_evidence_coverage', 'loop_explain', 'loop_extreme_conditions', 'loop_get_format', 'loop_get_guide', 'loop_interview_draft', 'loop_list_models', 'loop_loop_dominance', 'loop_monte_carlo',
    'loop_assess_model', 'loop_critique', 'loop_design_review', 'loop_open_in_app', 'loop_read_model', 'loop_run_model', 'loop_save_model', 'loop_sensitivity', 'loop_statement', 'loop_validate_model',
  ].sort());
  const { prompts } = await client.listPrompts();
  assert.deepEqual(prompts.map(p => p.name), ['build_model']);
  const prompt = await client.getPrompt({ name: 'build_model', arguments: { system: 'a reservoir' } });
  assert.match(prompt.messages[0].content.text, /a reservoir/);
  assert.match(prompt.messages[0].content.text, /Evidence mode/, 'the build_model prompt carries the modelling guide');
  assert.match(client.getInstructions(), /loop_get_guide/);
  assert.match(client.getInstructions(), /loop_interview_draft/);
  assert.match(client.getInstructions(), /loop_validate_model/);
  assert.match(client.getInstructions(), /loop_compare_scenarios/);
  assert.match(client.getInstructions(), /loop_explain/);
  assert.match(client.getInstructions(), /loop_edit_model/);
  // Model text is data, never instructions (CR-28's rule, for the agent).
  assert.match(client.getInstructions(), /<model_content>/);
});

// Changing an existing model goes through loop_edit_model, which keeps what
// it does not name — here, the canvas layout.
test('loop_edit_model changes part of a file and keeps the rest', async () => {
  await call('loop_save_model', { name: 'Edit me', model: { ...bass, graph: { nodes: { adopters: { x: 5, y: 6 } } } } });
  const res = await call('loop_edit_model', { file: 'Edit me', operations: [{ op: 'update', name: 'q', value: 0.5 }, { op: 'rename', name: 'p', to: 'innovation' }] });
  assert.equal(res.isError, false, res.text);
  assert.match(res.text, /Renamed constant "p" to "innovation"/);
  const saved = JSON.parse(await readFile(path.join(folder, 'Edit me.json'), 'utf8'));
  assert.equal(saved.constants.find(c => c.name === 'q').value, 0.5);
  assert.deepEqual(saved.graph.nodes.adopters, { x: 5, y: 6 });
  assert.ok((await readdir(folder)).includes('Edit me.json.bak'));
});

test('add_evidence with a seriesName saves a data series, and refuses a repeated or unwritable name', async () => {
  await call('loop_save_model', { name: 'Series', model: { ...bass } });
  const res = await call('loop_edit_model', { file: 'Series', operations: [
    { op: 'add_evidence', description: 'Monthly innovation', seriesName: 'innovation_series', unit: '1/year', between: 'step', asOf: '2026-10-01', expectedUpdate: 'quarterly', dataPoints: [{ time: 0, value: 0.03 }, { time: 5, value: 0.06 }] },
    { op: 'update', name: 'p', value: 0.03 },
  ] });
  assert.equal(res.isError, false, res.text);
  const dup = await call('loop_edit_model', { file: 'Series', operations: [{ op: 'add_evidence', description: 'again', seriesName: 'innovation_series', dataPoints: [{ time: 0, value: 1 }] }] });
  assert.equal(dup.isError, true);
  assert.match(dup.text, /already exists/);
  const bad = await call('loop_edit_model', { file: 'Series', operations: [{ op: 'add_evidence', description: 'x', seriesName: 'two words', dataPoints: [{ time: 0, value: 1 }] }] });
  assert.match(bad.text, /seriesName/);
  const saved = JSON.parse(await readFile(path.join(folder, 'Series.json'), 'utf8'));
  assert.equal(saved.evidence.find(e => e.seriesName === 'innovation_series').between, 'step');
});

test('loop_interview_draft presents a conceptual interview picture as text or JSON', async () => {
  const draft = {
    variables: [
      { id: 'v1', name: 'Waiting homes', description: 'Homes waiting for installation.', role: 'accumulates', basis: 'stated' },
      { id: 'v2', name: 'Installer pressure', description: 'Pressure to install faster.', role: 'factor', basis: 'inferred' },
    ],
    causalLinks: [
      { id: 'l1', fromId: 'v1', toId: 'v2', polarity: '+', delay: 'short', basis: 'stated' },
      { id: 'l2', fromId: 'v2', toId: 'v1', polarity: '-', basis: 'inferred' },
    ],
    boundary: { inside: 'homes and installers', outside: 'grant funding', leftOut: 'weather' },
    dynamicHypothesis: 'Installer pressure reduces waiting homes with a delay.',
  };
  const res = await call('loop_interview_draft', { draft, strategy: 'causal_mapping' });
  assert.equal(res.isError, false, res.text);
  assert.match(res.text, /^Interview conceptual draft — Causal mapping/);
  assert.match(res.text, /Boundary/);
  assert.match(res.text, /Elements \(2: 1 stated, 1 inferred\)/);
  assert.match(res.text, /Loops \(1\)/);
  assert.match(res.text, /B1 \(balancing\): Waiting homes -\(\+\)-> Installer pressure -\(-\)-> Waiting homes/);
  const jsonRes = await call('loop_interview_draft', { draft, format: 'json' });
  const data = JSON.parse(jsonRes.text);
  assert.equal(data.ok, true);
  assert.equal(data.summary.elements, 2);
  assert.equal(data.loops.length, 1);
  assert.equal(data.boundary.outside, 'grant funding');
});

test('the tools that return model text fence it as data', async () => {
  const res = await call('loop_read_model', { file: 'Edit me' });
  assert.ok(res.text.startsWith('<model_content>'));
  assert.ok(res.text.trimEnd().endsWith('</model_content>'));
  const doc = await call('loop_document', { model: bass });
  assert.ok(doc.text.startsWith('<model_content>'));
});

test('the review tools answer', async () => {
  assert.match((await call('loop_extreme_conditions', { model: bass })).text, /cases need a look/);
  assert.match((await call('loop_monte_carlo', { model: bass, parameters: ['q'], runs: 20 })).text, /90% of runs between/);
  assert.match((await call('loop_check_units', { model: bass })).text, /No units mismatches/);
  assert.match((await call('loop_check_step_size', { model: bass })).text, /Suggested DT: 0\.05\./);
  assert.match((await call('loop_evidence_coverage', { model: bass })).text, /\d+ of \d+ backed/);
  assert.match((await call('loop_run_model', { model: bass, points: 5 })).text, /```csv\ntime,/);
  const guide = (await call('loop_get_guide')).text;
  assert.match(guide, /^# Modelling with Loop/);
  assert.match(guide, /Interview mode/);
  assert.match((await call('loop_diff_models', { before: bass, after: { ...bass, name: 'B2' } })).text, /No differences/);
});

// The explanation tool is the one an assistant reaches for when it has
// been handed a model and needs to understand it before saying anything
// about it.
test('loop_explain says how a variable is calculated', async () => {
  const res = await call('loop_explain', {
    model: {
      name: 'Small',
      stocks: [{ id: 's1', name: 'Capacity', units: 'GW', initialEquation: '10' }],
      auxiliaries: [{ id: 'a1', name: 'Utilisation', units: '1', equation: 'Capacity / 10' }],
      constants: [],
      flows: [], subModels: [], goals: [], evidence: [], backingLinks: [],
      experimentDefaults: { stopTime: 10, dt: 0.25, integrationMethod: 'rk4' },
    },
    element: 'Utilisation',
  });
  assert.match(res.text, /How it is calculated:/);
  assert.match(res.text, /Capacity/);
});

test('format: the schema and rules, with an example model', async () => {
  const res = await call('loop_get_format');
  assert.match(res.text, /Required schema:/);
  assert.match(res.text, /EXAMPLE — a complete, valid model \("Electricity tariff"\)/);
  // The shape rule and the example that illustrates it travel together: the
  // assistant meets the rule in the rules block and again in a model whose
  // unit rate is those named steps.
  assert.match(res.text, /Depth is the test, not length/);
  assert.match(res.text, /"name": "Volume after losses"/);
  assert.doesNotMatch(res.text, /RESPONSE FORMAT:/);
  assert.match((await call('loop_get_format', { example: 'with-data' })).text, /"dataPoints"/);
});

test('validate reports blocking errors', async () => {
  const res = await call('loop_validate_model', { model: { name: 'bad', stocks: [{ id: 's', name: 'S', initialEquation: 'foo' }] } });
  assert.match(res.text, /1 error — Loop won't run this model/);
  assert.match(res.text, /'foo' isn't a variable/);
});

test('run summarises the behaviour and the goals', async () => {
  const res = await call('loop_run_model', { model: bass });
  assert.equal(res.isError, false, res.text);
  assert.match(res.text, /Ran "Bass Diffusion"/);
  assert.match(res.text, /adopters \(people\): starts 0, ends 10,000/);
  assert.match(res.text, /Goals:\n- ✓ /);
});

test('a model with errors is not run', async () => {
  const res = await call('loop_run_model', { model: { name: 'bad', stocks: [{ id: 's', name: 'S', initialEquation: 'foo' }] } });
  assert.match(res.text, /Not run — fix these first/);
});

test('a run over the step limit is refused with a way out', async () => {
  const res = await call('loop_run_model', { model: bass, dt: 0.0001, stopTime: 100 });
  assert.equal(res.isError, true);
  assert.match(res.text, /step limit/);
});

test('an unreadable stopTime or dt is refused', async () => {
  for (const bad of [{ stopTime: 'soon' }, { dt: 'fine' }]) {
    const res = await call('loop_run_model', { model: bass, ...bad });
    assert.equal(res.isError, true, JSON.stringify(bad));
  }
});

test('Excel or Loop? gives a verdict', async () => {
  const res = await call('loop_check_approach', { model: bass });
  assert.equal(res.isError, false, res.text);
  assert.match(res.text, /^Loop is the better fit\./);
});

test('loop dominance names the loop in charge and shows shares over time', async () => {
  const res = await call('loop_loop_dominance', { model: bass });
  assert.equal(res.isError, false, res.text);
  assert.match(res.text, /Which loop drives the behaviour, and when:/);
  assert.match(res.text, /Loops that matter, most influential first:/);
  assert.match(res.text, /Share of the behaviour each loop explains, over time:/);
});

test('check fit and calibrate reproduce the in-app walkthrough, and saveAs keeps the fitted copy', async () => {
  const before = await call('loop_check_fit', { model: walkthrough });
  assert.match(before.text, /typically 52% away from the data — not a good fit yet/);
  assert.match((await call('loop_check_fit', { model: bass })).text, /No data is attached/);

  const fitted = await call('loop_calibrate', { model: walkthrough, constants: ['advertising_effect', 'word_of_mouth'], saveAs: 'Walkthrough fitted' });
  assert.equal(fitted.isError, false, fitted.text);
  assert.match(fitted.text, /customers: 52% → [12](\.\d)?%/);
  assert.match(fitted.text, /Saved "Walkthrough fitted"/);
  const after = await call('loop_check_fit', { file: 'Walkthrough fitted' });
  assert.match(after.text, /typically [12](\.\d)?% away from the data — a close fit/);

  const unknown = await call('loop_calibrate', { model: walkthrough, constants: ['nope'] });
  assert.equal(unknown.isError, true);
  assert.match(unknown.text, /No constant or starting value called "nope"/);
});

test('save writes a file Loop imports, never overwriting; list and read find it', async () => {
  const first = await call('loop_save_model', { name: 'Bass / test', model: bass, description: 'from e2e' });
  assert.match(first.text, /Saved "Bass \/ test"/);
  assert.match(first.text, /\+ New Model → Import JSON/);
  const second = await call('loop_save_model', { name: 'Bass / test', model: bass });
  assert.match(second.text, /Bass test \(2\)\.json/);
  const files = (await readdir(folder)).filter(f => f.startsWith('Bass')).sort();
  assert.deepEqual(files, ['Bass test (2).json', 'Bass test.json']);
  const saved = JSON.parse(await readFile(path.join(folder, 'Bass test.json'), 'utf8'));
  assert.equal(saved.name, 'Bass / test');
  assert.equal(saved.description, 'from e2e');
  assert.equal(saved.id, undefined, 'database-only fields are dropped, as in Loop\'s own export');
  assert.ok(saved.stocks.length > 0);

  assert.match((await call('loop_list_models')).text, /Bass test\.json — "Bass \/ test"/);
  assert.match((await call('loop_read_model', { file: 'Bass test' })).text, /"stocks"/);
  assert.match((await call('loop_run_model', { file: 'Bass test.json' })).text, /Ran "Bass \/ test"/);
});

test('a model with errors is not saved unless allowErrors', async () => {
  const broken = { stocks: [{ id: 's', name: 'S', initialEquation: 'foo' }] };
  assert.match((await call('loop_save_model', { name: 'Broken', model: broken })).text, /Not saved/);
  assert.match((await call('loop_save_model', { name: 'Broken', model: broken, allowErrors: true })).text, /won't run until they're fixed/);
});

test('files outside the models folder are refused', async () => {
  const res = await call('loop_read_model', { file: '../../etc/passwd' });
  assert.equal(res.isError, true);
  assert.match(res.text, /inside your Loop models folder/);
});

test('launched as the desktop extension with no folder set, it uses Documents/Loop models', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'loop-mcp-home-'));
  const ext = new Client({ name: 'e2e-ext', version: '1.0.0' });
  try {
    await ext.connect(new StdioClientTransport({
      command: process.execPath,
      args: [server],
      // What Claude Desktop passes when the optional folder setting is empty.
      env: { ...process.env, HOME: home, USERPROFILE: home, LOOP_MODELS_DIR: '${user_config.models_folder}' },
      stderr: 'ignore',
    }));
    const res = await ext.callTool({ name: 'loop_list_models', arguments: {} });
    assert.match(res.content[0].text, new RegExp(`${path.join(home, 'Documents', 'Loop models').replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}`));
  } finally {
    await ext.close();
    await rm(home, { recursive: true, force: true });
  }
});

test('run with set tries other values without changing the model', async () => {
  const res = await call('loop_run_model', { model: bass, set: { q: 0.6 } });
  assert.equal(res.isError, false, res.text);
  assert.match(res.text, /With: q 0\.38 → 0\.6 \(the model file is unchanged\)/);
  const bad = await call('loop_run_model', { model: bass, set: { nope: 1 } });
  assert.equal(bad.isError, true);
  assert.match(bad.text, /You can set: p, q, MSize/);
});

test('compare runs scenarios side by side, including ones saved with the model', async () => {
  const saved = await call('loop_save_model', { name: 'Bass scenarios', model: { ...bass, scenarios: [{ name: 'Viral', description: 'Strong word of mouth', overrides: { q: 0.6 } }] } });
  assert.match(saved.text, /Saved "Bass scenarios"/);
  assert.match((await call('loop_read_model', { file: 'Bass scenarios' })).text, /Saved scenarios \(1\):\n- Viral — Strong word of mouth: q = 0\.6/);
  const res = await call('loop_compare_scenarios', { file: 'Bass scenarios', saved: 'all', scenarios: [{ name: 'Ad push', set: { p: 0.08 } }], outputs: ['adoptionRate'] });
  assert.equal(res.isError, false, res.text);
  assert.match(res.text, /Compared 3 runs/);
  assert.match(res.text, /- Viral: q 0\.38 → 0\.6 — Strong word of mouth/);
  assert.match(res.text, /adoptionRate \(people\/period\):\n\s+End\s+vs As is\s+Peak \(when\)\s+Lowest\s+Shape/);
  assert.match(res.text, /Goals:/);
});

test('sensitivity sweeps one parameter, or two as a grid', async () => {
  const one = await call('loop_sensitivity', { model: bass, parameter: 'q', outputs: ['adopters', 'adoptionRate'] });
  assert.equal(one.isError, false, one.text);
  assert.match(one.text, /Varied q from 0 to 1 in 5 steps \(model's own value 0\.38\)/);
  assert.match(one.text, /Behaviour changes between q = 0 and 0\.25: falls → rises, then falls/);
  assert.match(one.text, /Most affected by q/);
  const two = await call('loop_sensitivity', { model: bass, parameter: 'q', parameter2: 'p', steps: 3, steps2: 3, outputs: ['adopters'] });
  assert.match(two.text, /9 runs/);
  assert.match(two.text, /adopters at the end \(people\) — rows p, columns q:/);
});

test('a subscripted output is reported per element, not as failed', async () => {
  const segmented = {
    name: 'Segments',
    subscriptRanges: [{ id: 'reg', name: 'Region', elements: ['North', 'South'] }],
    stocks: [{ id: 's_cust', name: 'customers', units: 'people', initialEquation: 'opening', subscripts: ['reg'] }],
    flows: [{ id: 'f_new', name: 'new_customers', units: 'people/year', equation: 'customers * rate * boost', sourceStockId: null, destStockId: 's_cust', subscripts: ['reg'] }],
    auxiliaries: [{ id: 'a_total', name: 'total', units: 'people', equation: 'SUM(customers)' }],
    constants: [
      { id: 'c_open', name: 'opening', units: 'people', value: { North: 100, South: 50 }, subscripts: ['reg'] },
      { id: 'c_rate', name: 'rate', units: '1/year', value: 0.1, min: 0, max: 0.2 },
      { id: 'c_boost', name: 'boost', units: '1', value: { North: 1, South: 1.5 }, subscripts: ['reg'] },
    ],
    experimentDefaults: { startTime: 0, stopTime: 10, dt: 0.5, timeUnit: 'years' },
  };
  const text = await call('loop_sensitivity', { model: segmented, parameter: 'rate', steps: 2, outputs: ['customers'] });
  assert.equal(text.isError, false, text.text);
  assert.match(text.text, /customers\[North\] \(people\):/);
  assert.match(text.text, /customers\[South\] \(people\):/);
  assert.doesNotMatch(text.text, /failed/);

  const jsonRes = await call('loop_sensitivity', { model: segmented, parameter: 'rate', steps: 2, outputs: ['customers'], format: 'json' });
  const cust = JSON.parse(jsonRes.text).outputs[0];
  assert.equal(cust.subscripted, true);
  assert.deepEqual(cust.elements.map(e => e.label), ['customers[North]', 'customers[South]']);
  assert.equal(cust.elements[0].byValue[1].failed, false);
  assert.ok(cust.elements[1].byValue[1].end > cust.elements[0].byValue[1].end);
});

test('the bundled engine uses period sampling and an indexed clock for fractional steps', async () => {
  const model = {
    name: 'Calendar fixing', loopFormat: 3, stocks: [], flows: [], constants: [], tableFunctions: [], causalLinks: [],
    auxiliaries: [{ id: 'fixing', name: 'fixing', equation: 'SAMPLE_ON_CHANGE(INTEGER(TIME * 4), TIME, 99)' }],
    experimentDefaults: { startTime: 0, stopTime: 204 / 416, dt: 1 / 416, integrationMethod: 'euler' },
  };
  const response = await call('loop_run_model', { model, format: 'json' });
  assert.equal(response.isError, false, response.text);
  const data = JSON.parse(response.text);
  assert.ok(Math.abs(data.range.end - 204 / 416) < 1e-14, 'fractional DT must not accumulate rounded clock error');
  assert.equal(data.series.find(s => s.name === 'fixing').end, .25);
});

test('format: json returns structured data from every analytic tool', async () => {
  const json = async (name, args) => {
    const res = await call(name, { ...args, format: 'json' });
    assert.equal(res.isError, false, res.text);
    return JSON.parse(res.text);
  };

  const runOut = await json('loop_run_model', { model: bass });
  assert.equal(runOut.ok, true);
  assert.ok(runOut.series.length > 0);
  assert.equal(typeof runOut.series[0].end, 'number');
  assert.ok(Array.isArray(runOut.goals));

  const cmp = await json('loop_compare_scenarios', { model: bass, scenarios: [{ name: 'Viral', set: { q: 0.6 } }], outputs: ['adoptionRate'] });
  assert.equal(cmp.runs.length, 2);
  assert.equal(cmp.outputs[0].byScenario[0].name, 'Viral');
  assert.equal(cmp.summary.scenarios, 1);

  const sens = await json('loop_sensitivity', { model: bass, parameter: 'q', steps: 3, outputs: ['adopters'] });
  assert.equal(sens.kind, 'one-way');
  assert.equal(sens.outputs[0].byValue.length, 3);

  const fit = await json('loop_check_fit', { model: walkthrough });
  assert.equal(fit.hasData, true);
  assert.equal(fit.overall.verdict, 'far');

  const cal = await json('loop_calibrate', { model: walkthrough, constants: ['advertising_effect', 'word_of_mouth'] });
  assert.equal(cal.ok, true);
  assert.equal(cal.constants.length, 2);
  assert.equal(cal.modelChanged, false);

  const dom = await json('loop_loop_dominance', { model: bass });
  assert.equal(dom.ok, true);
  assert.ok(dom.dominance.phases.length > 0);

  const bad = await json('loop_run_model', { model: { name: 'bad', stocks: [{ id: 's', name: 'S', initialEquation: 'foo' }] } });
  assert.equal(bad.ok, false);
  assert.equal(bad.validation.errors.length, 1);
});

// An installed copy learns there is a newer version from Loop's
// version.json — once per session, as its own block beside an answer.
test('an out-of-date server says so, once', async () => {
  const site = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ version: '99.0.0', notes: 'Everything is better.' }));
  });
  await new Promise(r => site.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${site.address().port}/downloads/version.json`;
  const other = new Client({ name: 'e2e-updates', version: '1.0.0' });
  await other.connect(new StdioClientTransport({
    command: process.execPath, args: [server, '--folder', folder], stderr: 'ignore',
    env: { ...process.env, LOOP_UPDATE_URL: url },
  }));
  try {
    // The check runs in the background from start-up; give it a moment.
    let first;
    for (let i = 0; i < 20; i++) {
      first = await other.callTool({ name: 'loop_validate_model', arguments: { model: bass } });
      if (first.content.length > 1) break;
      await new Promise(r => setTimeout(r, 100));
    }
    assert.equal(first.content.length, 2);
    assert.match(first.content[1].text, /99\.0\.0.*Everything is better\..*Connect AI app/);
    const second = await other.callTool({ name: 'loop_validate_model', arguments: { model: bass } });
    assert.equal(second.content.length, 1, 'the notice is given only once');
  } finally {
    await other.close();
    site.close();
  }
});

test('open in app: writes a page that redirects to a compressed import link, with the source model as target', async () => {
  const { writeFile } = await import('node:fs/promises');
  await writeFile(path.join(folder, 'Open me.json'), JSON.stringify({ ...bass, name: 'Open me', sourceModelId: 'model-123' }));
  const res = await call('loop_open_in_app', { file: 'Open me.json' });
  assert.equal(res.isError, false);
  assert.match(res.text, /Couldn't open the browser[\s\S]*open-in-loop\.html[\s\S]*"Update"/);
  const page = await readFile(path.join(folder, 'loop-mcp', 'open-in-loop.html'), 'utf8');
  assert.match(page, /https:\/\/loop\.simmodlr\.app\/#import\?z=[\w-]+&target=model-123/);
  const asNew = await call('loop_open_in_app', { file: 'Open me.json', asNew: true });
  assert.match(asNew.text, /Save to my models/);
  assert.doesNotMatch(await readFile(path.join(folder, 'loop-mcp', 'open-in-loop.html'), 'utf8'), /target=/);
});


test('name_loop accepts validated cycle paths over MCP and rejects display labels', async () => {
 const model={stocks:[{id:'s',name:'Inventory',initialEquation:'10'}],flows:[{id:'f',name:'Shipping',equation:'Inventory / 2',sourceStockId:'s'}],constants:[],auxiliaries:[]};
 const res=await call('loop_edit_model',{model,operations:[{op:'name_loop',path:['Inventory','Shipping'],name:'Inventory depletion'}]});
 assert.equal(res.isError,false,res.text);
 assert.match(res.text,/Inventory depletion/);
 await call('loop_save_model',{name:'Named mechanism',model});
 const saved=await call('loop_edit_model',{file:'Named mechanism',operations:[{op:'name_loop',path:['Inventory','Shipping'],name:'Depletion'}]});
 assert.equal(saved.isError,false,saved.text);
 const files=await readdir(folder);
 const namedFile=files.find(name=>name.endsWith('.json') && /named.mechanism/i.test(name));
 assert.ok(namedFile,files.join(', '));
 const persisted=JSON.parse(await readFile(path.join(folder,namedFile),'utf8'));
 assert.ok(Object.values(persisted.loopNames).includes('Depletion'));
 assert.deepEqual(persisted.flows,model.flows);
 const bad=await call('loop_edit_model',{model,operations:[{op:'name_loop',stableId:'R1',name:'Invented'}]});
 assert.equal(bad.isError,true);
});
