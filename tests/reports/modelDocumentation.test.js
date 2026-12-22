import { describe, test, expect } from 'vitest';
import {
  buildModelDocumentation,
  modelDocumentationMarkdown,
  modelDocumentationHtml,
} from '../../src/reports/modelDocumentation.js';

const model = {
  name: 'UK energy pathways',
  description: 'A decarbonisation pathway model.',
  notes: 'Assumes a 2030 policy switch.',
  stocks: [
    { id: 's1', name: 'Capacity', units: 'GW', description: 'Installed capacity.', initialEquation: '10', subModelId: 'sm1' },
    { id: 's2', name: 'Emissions', units: 'tonnes/yr', initialEquation: '100' },
  ],
  flows: [
    { id: 'f1', name: 'Build rate', units: 'GW/yr', equation: '1', sourceStockId: null, destStockId: 's1' },
    { id: 'f2', name: 'Retirement', units: 'GW/yr', equation: '0.5', sourceStockId: 's1', destStockId: null },
  ],
  auxiliaries: [
    { id: 'a1', name: 'Utilisation', units: '%', equation: '80' },
  ],
  constants: [
    { id: 'c1', name: 'Cost', units: '£/MW', value: '50', min: '10', max: '100' },
  ],
  subModels: [{ id: 'sm1', name: 'Supply', color: '#ff0000' }],
  causalLinks: [
    { id: 'cl1', fromId: 's1', toId: 'f1', polarity: '+' },
  ],
  goals: [
    { id: 'g1', label: 'Net zero by 2050', variableId: 's2', metric: 'final', operator: '<', target: '5' },
  ],
  evidence: [
    { id: 'e1', type: 'data', description: 'Historical capacity data', source: 'National Grid', dateCaptured: '2026-01-01', dataPoints: [{ time: 0, value: 1 }] },
  ],
  assumptions: [
    { id: 'as1', text: 'Build rates are unconstrained', contested: true, confidence: 'low' },
  ],
  backingLinks: [
    { id: 'bl1', recordType: 'evidence', recordId: 'e1', targetType: 'stock', targetId: 's1' },
    { id: 'bl2', recordType: 'assumption', recordId: 'as1', targetType: 'variable', targetId: 'a1' },
  ],
};

// The same model with its flows INSIDE the sub-model, and a boundary in
// both directions, so the documentation's sub-model section has something
// to show: an inside flow that reads an outside constant (an input), an
// outside calculation that reads the inside stock (an output), and the
// internal accumulation structure itself.
const withStructure = {
  ...model,
  auxiliaries: [
    { id: 'a1', name: 'Utilisation', units: '%', equation: 'Capacity * 0.8' },
  ],
  constants: [
    { id: 'c1', name: 'Cost', units: '£/MW', value: '50', min: '10', max: '100' },
    { id: 'c2', name: 'Base rate', units: 'GW/yr', value: '2' },
  ],
  flows: [
    // A name with a space is a quoted identifier — the Vensim convention
    // the equation parser uses.
    { id: 'f1', name: 'Build rate', units: 'GW/yr', equation: '"Base rate"', sourceStockId: null, destStockId: 's1', subModelId: 'sm1' },
    { id: 'f2', name: 'Retirement', units: 'GW/yr', equation: '1', sourceStockId: 's1', destStockId: null, subModelId: 'sm1' },
  ],
};

// A sub-model with a feedback loop inside it: Retirement drains Capacity
// at a rate set by Capacity itself.
const withLoop = {
  ...withStructure,
  flows: withStructure.flows.map(f => (f.id === 'f2' ? { ...f, equation: 'Capacity * 0.1' } : f)),
};

describe('buildModelDocumentation', () => {
  test('lists every variable with its kind, units and equation', () => {
    const doc = buildModelDocumentation(model);
    expect(doc.variables).toHaveLength(6);
    const capacity = doc.variables.find(v => v.name === 'Capacity');
    expect(capacity.kind).toBe('stock');
    expect(capacity.units).toBe('GW');
    expect(capacity.equation).toBe('10');
    const build = doc.variables.find(v => v.name === 'Build rate');
    expect(build.equation).toBe('1');
    const cost = doc.variables.find(v => v.name === 'Cost');
    expect(cost.equation).toBe('50');
    expect(cost.min).toBe('10');
  });

  test('a stock lists its inflows and outflows by name', () => {
    const doc = buildModelDocumentation(model);
    const capacity = doc.variables.find(v => v.name === 'Capacity');
    expect(capacity.inflows).toEqual(['Build rate']);
    expect(capacity.outflows).toEqual(['Retirement']);
  });

  test('a variable shows the evidence and assumptions that back it', () => {
    const doc = buildModelDocumentation(model);
    const capacity = doc.variables.find(v => v.name === 'Capacity');
    expect(capacity.backing).toHaveLength(1);
    expect(capacity.backing[0].recordType).toBe('evidence');
    expect(capacity.backing[0].detail).toContain('Historical capacity data');

    const utilisation = doc.variables.find(v => v.name === 'Utilisation');
    expect(utilisation.backing[0].recordType).toBe('assumption');
    expect(utilisation.backing[0].detail).toContain('contested');
  });

  test('a variable with no backing shows none rather than being skipped', () => {
    const doc = buildModelDocumentation(model);
    const emissions = doc.variables.find(v => v.name === 'Emissions');
    expect(emissions.backing).toEqual([]);
  });

  test('reports how much of the model is backed', () => {
    const doc = buildModelDocumentation(model);
    // 6 variables (2 stocks, 2 flows, 1 auxiliary, 1 constant) + 1 causal
    // link = 7 targets; 2 of them are backed.
    expect(doc.coverage.total).toBe(7);
    expect(doc.coverage.backed).toBe(2);
  });

  test('a backing link pointing at a deleted record is ignored, not rendered as a gap', () => {
    const withGhost = { ...model, backingLinks: [...model.backingLinks, { id: 'bl9', recordType: 'evidence', recordId: 'missing', targetType: 'stock', targetId: 's2' }] };
    const doc = buildModelDocumentation(withGhost);
    const emissions = doc.variables.find(v => v.name === 'Emissions');
    expect(emissions.backing).toEqual([]);
  });

  test('causal links are listed by variable name with their polarity', () => {
    const doc = buildModelDocumentation(model);
    expect(doc.causalLinks).toHaveLength(1);
    expect(doc.causalLinks[0].from).toBe('Capacity');
    expect(doc.causalLinks[0].to).toBe('Build rate');
    expect(doc.causalLinks[0].polarity).toBe('+');
  });

  test('sub-models list their members', () => {
    const doc = buildModelDocumentation(model);
    expect(doc.subModels[0].name).toBe('Supply');
    expect(doc.subModels[0].members.map(m => m.name)).toEqual(['Capacity']);
  });

  // A sub-model used to be a wall of member names — thirty-six of them
  // for a real model, which describes nothing. What a reader needs is
  // what the sub-model takes in, what it feeds out, and how it is put
  // together internally. That comes from the explanation engine.
  test('a sub-model says what it takes in and what it feeds out', () => {
    const doc = buildModelDocumentation(model);
    const sm = doc.subModels[0];
    // The Build rate flow lives outside the sub-model but moves its
    // stock, so it comes in across the boundary.
    expect(sm.inputs.map(i => i.name)).toEqual(['Build rate']);
    expect(sm.inputs[0].via).toBe('flow');
    // The Retirement flow is outside but draws from the sub-model's own
    // stock, so the sub-model feeds it.
    expect(sm.outputs.map(o => o.name)).toEqual(['Retirement']);
    expect(sm.outputs[0].via).toBe('flow');
    expect(sm.stocks[0].name).toBe('Capacity');
    expect(sm.evidenceCoverage).toEqual({ backed: 1, total: 1 });
  });

  test('a sub-model shows how it is put together internally', () => {
    const doc = buildModelDocumentation(withStructure);
    const sm = doc.subModels[0];
    expect(sm.internalFlows.map(f => f.name)).toEqual(['Build rate', 'Retirement']);
    expect(sm.internalFlows[1].from).toBe('Capacity');
    expect(sm.internalFlows[1].to).toBeNull();
    // An inside flow that reads an outside constant: an input, by
    // equation.
    expect(sm.inputs.map(i => i.name)).toEqual(['Base rate']);
    expect(sm.inputs[0].via).toBe('equation');
    // An outside calculation that reads the inside stock: an output, by
    // equation. The output is the inside variable; `to` says who reads
    // it.
    expect(sm.outputs.map(o => o.name)).toEqual(['Capacity']);
    expect(sm.outputs[0].via).toBe('equation');
    expect(sm.outputs[0].to).toBe('Utilisation');
  });

  test('a sub-model reports its own evidence coverage', () => {
    const doc = buildModelDocumentation(model);
    expect(doc.subModels[0].evidenceCoverage).toEqual({ backed: 1, total: 1 });
  });

  test('an empty model produces an empty document rather than throwing', () => {
    const doc = buildModelDocumentation({});
    expect(doc.variables).toEqual([]);
    expect(doc.coverage).toEqual({ backed: 0, total: 0 });
    expect(doc.name).toBe('Untitled model');
  });
});

describe('modelDocumentationMarkdown', () => {
  const doc = buildModelDocumentation(model);
  const md = modelDocumentationMarkdown(doc);

  test('names the model and carries its description', () => {
    expect(md).toContain('# UK energy pathways');
    expect(md).toContain('A decarbonisation pathway model.');
  });

  test('has a summary table with the counts', () => {
    expect(md).toContain('| Stocks | 2 |');
    expect(md).toContain('| Flows | 2 |');
    expect(md).toContain('| Evidence records | 1 |');
  });

  test('lists each variable with its equation and its backing', () => {
    expect(md).toContain('#### Capacity (GW)');
    expect(md).toContain('`10`');
    expect(md).toContain('Historical capacity data');
  });

  test('says so explicitly when a variable has no backing', () => {
    expect(md).toContain('_none recorded_');
  });

  test('lists goals, evidence and assumptions', () => {
    expect(md).toContain('## Goals');
    expect(md).toContain('Net zero by 2050');
    expect(md).toContain('## Evidence');
    expect(md).toContain('National Grid');
    expect(md).toContain('## Assumptions');
    expect(md).toContain('**(contested)**');
  });

  test('includes the model notes', () => {
    expect(md).toContain('Assumes a 2030 policy switch.');
  });

  // A sub-model used to be a wall of member names. It is now a
  // description: what it takes in, what it feeds out, and how it is put
  // together internally.
  test('describes each sub-model rather than listing its members', () => {
    const structureMd = modelDocumentationMarkdown(buildModelDocumentation(withStructure));
    expect(structureMd).toContain('### Supply');
    expect(structureMd).toContain('**Takes in from outside**');
    expect(structureMd).toContain('**How it is put together internally:**');
    expect(structureMd).toContain('**Members:**');
  });
});

describe('modelDocumentationHtml', () => {
  const html = modelDocumentationHtml(buildModelDocumentation(model));

  test('is a complete HTML document with the model name in the title', () => {
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<title>UK energy pathways — Model Documentation</title>');
  });

  test('shows the variables and their backing', () => {
    expect(html).toContain('Capacity');
    expect(html).toContain('Historical capacity data');
  });

  test('escapes user content so a name cannot inject markup', () => {
    const nasty = buildModelDocumentation({ name: '<script>alert(1)</script>', stocks: [] });
    const out = modelDocumentationHtml(nasty);
    expect(out).not.toContain('<script>');
    expect(out).toContain('&lt;script&gt;');
  });

  // The notes are Markdown — they come from the Overview page, where
  // they are rendered. In the printed document they were dumped into a
  // single escaped paragraph, so "## Caveats" appeared as a literal
  // "## Caveats" and a bullet list as one long line.
  test('renders the notes as Markdown, not as one escaped paragraph', () => {
    const withNotes = buildModelDocumentation({
      ...model,
      notes: '## Caveats\n\n- Demand is uncertain\n- **Grid** is the constraint',
    });
    const out = modelDocumentationHtml(withNotes);
    expect(out).toContain('<h2>Caveats</h2>');
    expect(out).toContain('<li>Demand is uncertain</li>');
    expect(out).toContain('<strong>Grid</strong>');
    expect(out).not.toContain('## Caveats');
  });

  test('the notes cannot inject markup either', () => {
    const withNotes = buildModelDocumentation({ ...model, notes: '<script>alert(1)</script>' });
    const out = modelDocumentationHtml(withNotes);
    expect(out).not.toContain('<script>');
    expect(out).toContain('&lt;script&gt;');
  });

  test('the sub-model section describes rather than lists', () => {
    const structureHtml = modelDocumentationHtml(buildModelDocumentation(withStructure));
    expect(structureHtml).toContain('2. Sub-models');
    expect(structureHtml).toContain('Takes in from outside');
    expect(structureHtml).toContain('How it is put together internally');
  });
});

// The published simulator builds the documentation from what its owner
// published. Without the evidence, the backing sections are left out —
// "none recorded" on every variable would say the model has no backing,
// when the reader has simply not been shown it.
// "Feedback loops it sits in" listed every loop through a sub-model. On a
// large model that is dozens of long member chains per sub-model, which no
// reader can use, so it is left out of every rendering.
describe('sub-model feedback loops', () => {
  const doc = buildModelDocumentation(withLoop);

  test('are not listed in the Markdown', () => {
    expect(modelDocumentationMarkdown(doc)).not.toContain('Feedback loops it sits in');
  });

  test('are not listed in the HTML', () => {
    expect(modelDocumentationHtml(doc)).not.toContain('Feedback loops it sits in');
  });
});

describe('model documentation — AI provenance', () => {
  test('is omitted when no AI provenance is recorded (existing documents unchanged)', () => {
    const doc = buildModelDocumentation(model);
    expect(doc.provenance).toBeNull();
    expect(modelDocumentationMarkdown(doc)).not.toContain('AI provenance');
    expect(modelDocumentationHtml(doc)).not.toContain('AI provenance');
  });

  test('lists the summary and tagged items in both Markdown and HTML', () => {
    const doc = buildModelDocumentation({
      ...model,
      provenance: {
        elements: { s1: { feature: 'describe', basis: 'inferred', review: 'accepted' } },
        causalLinks: { cl1: { feature: 'mcp', basis: 'unknown', review: 'unreviewed' } },
      },
    });
    expect(doc.provenance.summary).toMatchObject({ total: 2, inferred: 1, unknown: 1, unreviewed: 1 });
    const md = modelDocumentationMarkdown(doc);
    expect(md).toContain('## AI provenance');
    expect(md).toContain('2 AI-generated items: 1 element, 1 causal link.');
    expect(md).toContain('Capacity');
    expect(md).toContain('Capacity → Build rate');
    const html = modelDocumentationHtml(doc);
    expect(html).toContain('<h2>AI provenance</h2>');
    expect(html).toContain('2 AI-generated items');
    expect(html).toContain('unreviewed');
  });
});

describe('model documentation, formula parts', () => {
  // A printed page cannot hover a name, so a formula the app would outline
  // gets the same outline here — but only when it is over budget. Listing the
  // parts of every `price * 2` would triple the document to say nothing.
  const longModel = {
    name: 'Supplier',
    stocks: [],
    flows: [],
    auxiliaries: [
      {
        id: 'a1', name: 'Unit rate', units: 'p/kWh',
        equation: '(share_standard * kwh_standard + share_e7 * kwh_e7) * (blend * capped_flag * cap_unit + blend * (1 - capped_flag) * fwd * retail_losses)',
      },
      { id: 'a2', name: 'Simple', units: '1', equation: 'blend * 2' },
    ],
    constants: [
      { id: 'c1', name: 'share_standard', value: 0.4 },
      { id: 'c2', name: 'kwh_standard', value: 2900 },
      { id: 'c3', name: 'share_e7', value: 0.2 },
      { id: 'c4', name: 'kwh_e7', value: 4200 },
      { id: 'c5', name: 'blend', value: 1 },
      { id: 'c6', name: 'capped_flag', value: 1 },
      { id: 'c7', name: 'cap_unit', value: 10 },
      { id: 'c8', name: 'fwd', value: 9 },
      { id: 'c9', name: 'retail_losses', value: 1.05 },
    ],
  };

  test('a long formula is listed as its parts, in Markdown and HTML', () => {
    const doc = buildModelDocumentation(longModel);
    const md = modelDocumentationMarkdown(doc);
    const html = modelDocumentationHtml(doc);
    expect(doc.variables.find(v => v.id === 'a1').parts.length).toBeGreaterThan(2);
    expect(md).toContain('**Parts:**');
    expect(html).toContain('class="parts"');
    // The named branch survives into print, which is the point.
    expect(md).toMatch(/either\/or on capped_flag/);
  });

  test('a short formula gets no parts section', () => {
    const doc = buildModelDocumentation(longModel);
    const simple = doc.variables.find(v => v.id === 'a2');
    expect(simple.parts).toBeNull();
    expect(modelDocumentationMarkdown(doc)).not.toMatch(/Simple[\s\S]*Parts:/);
  });

  test('a constant is a value, not a formula, and gets no parts', () => {
    const doc = buildModelDocumentation(longModel);
    for (const v of doc.variables.filter(x => x.kind === 'constant')) expect(v.parts).toBeNull();
  });
});

describe('model documentation without the evidence', () => {
  const m = {
    name: 'M',
    stocks: [{ id: 's1', name: 'Stock', initialEquation: '1' }],
    flows: [], auxiliaries: [], constants: [],
  };
  test('no backing lines, no coverage figure, no evidence counts', () => {
    const doc = buildModelDocumentation(m, { includeEvidence: false });
    const html = modelDocumentationHtml(doc);
    const md = modelDocumentationMarkdown(doc);
    for (const text of [html, md]) {
      expect(text).not.toMatch(/Backing/);
      expect(text).not.toMatch(/Evidence records/);
    }
    expect(html).not.toContain('elements backed');
  });
  test('the default still shows them', () => {
    expect(modelDocumentationHtml(buildModelDocumentation(m))).toContain('Backing');
  });
  test('an evidence record sent without its series keeps its point count', () => {
    const doc = buildModelDocumentation({ ...m, evidence: [{ id: 'e1', description: 'x', dataPointCount: 12 }] });
    expect(doc.evidence[0].pointCount).toBe(12);
  });
});

// The modeller's output sections (engine/outputGroups.js) are the document's
// own table of contents: what it reports on, in the order the report uses.
describe('output sections in the documentation', () => {
  const sectioned = () => ({
    ...model,
    outputGroups: [
      { id: 'g1', name: 'Supply', variableIds: ['s1', 'f1'] },
      { id: 'g2', name: 'Emissions', variableIds: ['s2'] },
      { id: 'g3', name: 'Empty', variableIds: [] },
    ],
  });

  test('lists the sections and their variables in order', () => {
    const doc = buildModelDocumentation(sectioned());
    expect(doc.outputSections.map(s => s.name)).toEqual(['Supply', 'Emissions', 'Empty', 'Other']);
    expect(doc.outputSections[0].variables).toEqual([
      { name: 'Capacity', units: 'GW' },
      { name: 'Build rate', units: 'GW/yr' },
    ]);
  });

  test('Markdown carries them as a heading with a bullet per variable', () => {
    const md = modelDocumentationMarkdown(buildModelDocumentation(sectioned()));
    expect(md).toContain('## Outputs');
    expect(md).toContain('### Supply');
    expect(md).toContain('- Capacity (GW)');
    expect(md.indexOf('### Supply')).toBeLessThan(md.indexOf('### Emissions'));
  });

  test('HTML carries them too, with an empty section saying so', () => {
    const html = modelDocumentationHtml(buildModelDocumentation(sectioned()));
    expect(html).toContain('<h2>Outputs</h2>');
    expect(html).toContain('Capacity');
    expect(html).toContain('No variables.');
  });

  test('a model that has never been arranged gets no Outputs section', () => {
    const doc = buildModelDocumentation(model);
    expect(doc.outputSections).toEqual([]);
    expect(modelDocumentationMarkdown(doc)).not.toContain('## Outputs');
    expect(modelDocumentationHtml(doc)).not.toContain('<h2>Outputs</h2>');
  });
});

describe('subscripted values and per-element equations', () => {
  const subscripted = {
    name: 'Segments',
    description: '',
    subscriptRanges: [{ id: 'r1', name: 'Region', elements: ['East', 'West'] }],
    stocks: [
      { id: 's1', name: 'Customers', units: 'people', initialEquation: 'start_customers', subscripts: ['r1'], exceptEquations: { West: '2 * start_customers' } },
    ],
    flows: [],
    auxiliaries: [
      { id: 'a1', name: 'Total customers', units: 'people', equation: 'SUM(Customers)' },
    ],
    constants: [
      { id: 'c1', name: 'Start customers', units: 'people', value: { East: 100, West: 50 }, subscripts: ['r1'] },
    ],
    tableFunctions: [], subModels: [], causalLinks: [], referenceModes: [],
    evidence: [], assumptions: [], backingLinks: [],
    goals: [
      { id: 'g1', label: 'East customers', variableId: 's1', element: 'East', metric: 'final', operator: '>=', target: '100' },
    ],
    graph: { nodes: {}, edges: [] },
    experimentDefaults: {},
  };

  test('a subscripted constant is listed per element, not [object Object]', () => {
    const doc = buildModelDocumentation(subscripted);
    const c = doc.variables.find(v => v.name === 'Start customers');
    expect(c.equation).toBe('East: 100; West: 50');
    const md = modelDocumentationMarkdown(doc);
    expect(md).toContain('East: 100; West: 50');
    expect(md).not.toContain('[object Object]');
  });

  test('a per-element equation override is listed', () => {
    const doc = buildModelDocumentation(subscripted);
    const s = doc.variables.find(v => v.name === 'Customers');
    expect(s.overrides).toEqual([{ element: 'West', elementLabel: 'West', equation: '2 * start_customers' }]);
    const md = modelDocumentationMarkdown(doc);
    expect(md).toContain('Per-element equation — West');
    expect(md).toContain('2 * start_customers');
    const html = modelDocumentationHtml(doc);
    expect(html).toContain('Per-element equations');
    expect(html).toContain('West');
  });

  test('a goal on one element names the element', () => {
    const doc = buildModelDocumentation(subscripted);
    expect(doc.goals[0].variable).toBe('Customers[East]');
    const md = modelDocumentationMarkdown(doc);
    expect(md).toContain('Customers[East]');
  });
});

describe('per-element evidence in the documentation', () => {
  test('a link on an element is listed separately, not as the whole variable', () => {
    const m = {
      name: 'Segments',
      description: '',
      subscriptRanges: [{ id: 'r1', name: 'Region', elements: ['East', 'West'] }],
      stocks: [{ id: 's1', name: 'Customers', units: 'people', initialEquation: '0', subscripts: ['r1'] }],
      flows: [], auxiliaries: [], constants: [], tableFunctions: [], subModels: [], causalLinks: [], referenceModes: [],
      evidence: [{ id: 'ev-east', type: 'data', description: 'East sales records', source: 'CRM', dataPoints: [{ time: 0, value: 100 }] }],
      assumptions: [],
      backingLinks: [{ id: 'bl-east', recordType: 'evidence', recordId: 'ev-east', targetType: 'stock', targetId: 's1', element: 'East' }],
      goals: [],
      graph: { nodes: {}, edges: [] },
      experimentDefaults: {},
    };
    const doc = buildModelDocumentation(m);
    const s = doc.variables.find(v => v.name === 'Customers');
    expect(s.backing).toEqual([]);
    expect(s.elementBacking).toHaveLength(1);
    expect(s.elementBacking[0].label).toBe('East');
    expect(s.elementBacking[0].backing[0].detail).toMatch(/East sales records/);
    const md = modelDocumentationMarkdown(doc);
    expect(md).toMatch(/Evidence ev-east — East/);
    const html = modelDocumentationHtml(doc);
    expect(html).toMatch(/Evidence ev-east:/);
  });
});

describe('evidence sources in the documentation', () => {
  function citedModel(source) {
    return {
      name: 'Cited model',
      description: '',
      stocks: [{ id: 's1', name: 'Capacity', units: 'GW', initialEquation: '10' }],
      flows: [], auxiliaries: [], constants: [], tableFunctions: [], subModels: [], causalLinks: [], referenceModes: [],
      goals: [],
      evidence: [{ id: 'e1', name: 'Census', type: 'data', description: 'Capacity data', source, dataPoints: [] }],
      assumptions: [],
      backingLinks: [{ id: 'b1', recordType: 'evidence', recordId: 'e1', targetType: 'stock', targetId: 's1' }],
      experimentDefaults: {},
    };
  }

  test('a web address in a source is a link in the Markdown and the HTML', () => {
    const doc = buildModelDocumentation(citedModel('ONS 2025; https://example.com/data'));
    const md = modelDocumentationMarkdown(doc);
    expect(md).toContain('[https://example.com/data](https://example.com/data)');
    const html = modelDocumentationHtml(doc);
    expect(html).toContain('<a href="https://example.com/data" target="_blank" rel="noopener noreferrer nofollow">https://example.com/data</a>');
  });

  test('the link appears both in the per-variable backing and in the Evidence table', () => {
    const doc = buildModelDocumentation(citedModel('https://example.com/data'));
    const html = modelDocumentationHtml(doc);
    const matches = html.match(/<a href="https:\/\/example\.com\/data"/g) || [];
    expect(matches).toHaveLength(2); // the stock's backing line and the Evidence table
  });

  test('a source with no web address is still plain text', () => {
    const md = modelDocumentationMarkdown(buildModelDocumentation(citedModel('National Grid')));
    expect(md).toContain('National Grid');
    expect(md).not.toContain('](http');
  });

  test('an unsafe scheme is never emitted as a link', () => {
    const md = modelDocumentationMarkdown(buildModelDocumentation(citedModel('javascript:alert(1)')));
    expect(md).not.toContain('](javascript:');
    const html = modelDocumentationHtml(buildModelDocumentation(citedModel('javascript:alert(1)')));
    expect(html).not.toContain('href="javascript:');
  });

  test('query-string ampersands are escaped inside the href', () => {
    const html = modelDocumentationHtml(buildModelDocumentation(citedModel('https://example.com/data?a=1&b=2')));
    expect(html).toContain('href="https://example.com/data?a=1&amp;b=2"');
  });
});

describe('segment coverage in the documentation', () => {
  test('counts the individual elements that are backed', () => {
    const m = {
      name: 'Segments',
      description: '',
      subscriptRanges: [{ id: 'r1', name: 'Region', elements: ['East', 'West'] }],
      stocks: [{ id: 's1', name: 'Customers', units: 'people', initialEquation: '0', subscripts: ['r1'] }],
      flows: [], auxiliaries: [], constants: [], tableFunctions: [], subModels: [], causalLinks: [], referenceModes: [],
      evidence: [{ id: 'ev-east', type: 'data', description: 'East sales', source: 'CRM', dataPoints: [] }],
      assumptions: [],
      backingLinks: [{ id: 'b1', recordType: 'evidence', recordId: 'ev-east', targetType: 'stock', targetId: 's1', element: 'East' }],
      goals: [],
      graph: { nodes: {}, edges: [] },
      experimentDefaults: {},
    };
    const doc = buildModelDocumentation(m);
    expect(doc.segmentCoverage).toEqual({ backed: 1, total: 2 });
    const md = modelDocumentationMarkdown(doc);
    expect(md).toContain('Segments with backing evidence | 1 of 2 (50%)');
  });
});
