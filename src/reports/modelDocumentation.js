// Model documentation — a per-variable listing enriched with the evidence
// and assumptions that back it.
//
// This is the deliverable the evidence layer (ADR-017) has been building
// towards. A model with backing links is more auditable than one without,
// but until the backing links are *readable by someone who did not build
// the model*, the provenance graph only pays for itself inside Loop. This
// turns it into a document: every variable, what it is, what it does, and
// what backs it.
//
// Pure module: no DOM, no Supabase. The browser-side download/print
// triggers live in src/reports/reportDownload.js and the UI wiring in
// src/ui/execute/ReportActions.jsx and
// src/ui/visual-designer/panels/ModelDocumentationButton.jsx.

import { explainSubModel } from '../engine/modelExplanation.js';
import { buildOutputSections, hasAuthoredSections } from '../engine/outputGroups.js';
import { outlineForFormula, outlineToText, allVariableNames } from '../engine/formulaOutline.js';
import { elementLabel, elementVariableName, getSubscripts, elementsOfSubscripts, constantValueText } from '../engine/subscriptUtils.js';
import { markdownToHtml } from '../shared/markdown.js';
import { evidenceSourceParts } from '../shared/evidenceSource.js';
import { aiProvenanceSummary, aiProvenanceItems } from '../engine/provenance.js';

// The kinds of element a variable can be, in the order a reader wants
// them: the accumulation backbone first, then what moves it, then what is
// derived, then what is assumed.
const KIND_ORDER = ['stock', 'flow', 'auxiliary', 'constant'];

// Port groups of a declared sub-model (ADR-042), in reading order.
const PORT_GROUPS = [
  { port: 'in', title: 'Inputs' },
  { port: 'out', title: 'Outputs' },
  { port: 'flow', title: 'Flow ports' },
];

const KIND_LABEL = {
  stock: 'Stock',
  flow: 'Flow',
  auxiliary: 'Auxiliary',
  constant: 'Constant',
};

// The backing-link target types, and the label each one gets in the
// documentation. A variable is backed as a 'stock', 'flow' or 'variable'
// depending on its kind (see EvidenceCoveragePanel.jsx's own mapping,
// which this mirrors).
const TARGET_TYPE_LABEL = {
  stock: 'Stock',
  flow: 'Flow',
  variable: 'Variable',
  causal_link: 'Causal link',
  reference_mode: 'Reference mode',
  feedback_loop: 'Feedback loop',
};

function esc(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// A source is free text and may contain a web address ("ONS 2025;
// https://…"). In the document, only http(s) addresses become links — and
// the text around them is escaped exactly as before, so a source cannot
// inject markup into the printed file.
function escWithLinks(value) {
  return evidenceSourceParts(value).map(part => part.type === 'link'
    ? `<a href="${esc(part.href)}" target="_blank" rel="noopener noreferrer nofollow">${esc(part.text)}</a>`
    : esc(part.text)).join('');
}

// The Markdown form of the same decision: an explicit link, so the address
// stays clickable in a document pasted into an email or a repository.
function mdWithLinks(value) {
  return evidenceSourceParts(value).map(part => part.type === 'link'
    ? `[${part.text}](${part.href})`
    : part.text).join('');
}

// The equation a reader should see for a variable of each kind: a stock
// is defined by its initial condition, a flow and an auxiliary by their
// equation, a constant by its value. A subscripted constant's value is a
// per-element map; read it out per element rather than coercing the object
// to "[object Object]".
function equationFor(v, kind) {
  if (kind === 'stock') return v.initialEquation || '';
  if (kind === 'flow') return v.equation || '';
  if (kind === 'auxiliary') return v.equation || '';
  if (kind === 'constant') {
    return constantValueText(v.value);
  }
  return '';
}

// Per-element equation overrides, in the order the model stores them. A
// reader of the document must be able to see that one segment is not using
// the apply-to-all equation.
function overridesFor(v) {
  return Object.entries(v.exceptEquations || {}).map(([element, equation]) => ({
    element,
    elementLabel: elementLabel(element),
    equation: String(equation ?? ''),
  }));
}

// The parts of a long formula, as indented lines — the only form of the
// reading view that survives print. A reader of a printed page cannot hover a
// name, so a formula that the app would outline deserves the same outline
// here.
//
// Only over-budget formulas are expanded: listing the parts of `price * 2`
// under every variable would triple the document and say nothing.
function formulaParts(v, kind, names) {
  if (kind === 'constant') return null;
  const text = equationFor(v, kind);
  if (!text) return null;
  const result = outlineForFormula(text, names);
  if (!result.ok || !result.budget.over) return null;
  return outlineToText(result.outline, { indent: '  ' }).split('\n');
}

// A one-line description of what backs a record, for the documentation's
// per-variable listing.
function backingDetail(record, recordType) {
  if (recordType === 'assumption') {
    const bits = [record.text || ''];
    if (record.contested) bits.push('(contested)');
    if (record.confidence) bits.push(`(confidence: ${record.confidence})`);
    return bits.filter(Boolean).join(' ');
  }
  const bits = [record.description || ''];
  if (record.type) bits.push(`[${String(record.type).replace(/_/g, ' ')}]`);
  if (record.source) bits.push(`— ${record.source}`);
  return bits.filter(Boolean).join(' ');
}

/**
 * Builds the structured documentation for a model.
 *
 * Returns a plain object — no formatting decisions — so the Markdown and
 * HTML renderers below can present the same facts without either of them
 * owning the data.
 *
 * `includeEvidence: false` is for a reader who has not been given the
 * evidence — the published simulator, unless its owner shares it. The
 * evidence sections, the coverage figure and every "Backing: none
 * recorded" line are left out: they would say the model has no backing,
 * when the truth is that the reader has not been shown it.
 */
export function buildModelDocumentation(model, { includeEvidence = true, robustness = null } = {}) {
  const m = model || {};
  const stocks = m.stocks || [];
  const flows = m.flows || [];
  const auxiliaries = m.auxiliaries || [];
  const constants = m.constants || [];
  const evidence = m.evidence || [];
  const assumptions = m.assumptions || [];
  const backingLinks = m.backingLinks || [];

  const evidenceById = new Map(evidence.map(e => [e.id, e]));
  const assumptionById = new Map(assumptions.map(a => [a.id, a]));

  const nameOf = id => {
    for (const group of [stocks, flows, auxiliaries, constants]) {
      const found = group.find(v => v.id === id);
      if (found) return found.name;
    }
    return id;
  };

  const subModelName = id => (m.subModels || []).find(sm => sm.id === id)?.name || null;

  // The backing links that point at one target, resolved to a readable
  // description. `element` undefined means every link (whole variable and
  // elements); null means the whole-variable links only. Sorted
  // evidence-first, then by id, so the listing order is stable across
  // regenerations (a document that reshuffles itself between runs is a
  // document nobody trusts).
  const backingFor = (targetType, targetId, element = undefined) => backingLinks
    .filter(bl => bl.targetType === targetType && bl.targetId === targetId
      && (element === undefined || (bl.element || null) === element))
    .map(bl => {
      const isEvidence = bl.recordType === 'evidence';
      const record = isEvidence ? evidenceById.get(bl.recordId) : assumptionById.get(bl.recordId);
      if (!record) return null;
      return {
        recordType: bl.recordType,
        id: record.id,
        name: record.name || record.id,
        element: bl.element || null,
        detail: backingDetail(record, bl.recordType),
        contested: !!record.contested,
        strength: record.strength || null,
        source: record.source || null,
        dateCaptured: record.dateCaptured || null,
      };
    })
    .filter(Boolean)
    .sort((a, b) => (a.recordType === b.recordType ? String(a.id).localeCompare(String(b.id)) : a.recordType === 'evidence' ? -1 : 1));

  const variables = [];
  const formulaNames = allVariableNames(m);
  const rangeById = Object.fromEntries((m.subscriptRanges || []).map(r => [r.id, r]));
  const elementCountOf = v => {
    const subs = getSubscripts(v);
    return subs.length ? elementsOfSubscripts(subs, rangeById).length : 0;
  };
  const elementBackingFor = (v, targetType) => {
    const links = backingFor(targetType, v.id);
    const elements = [...new Set(links.map(l => l.element).filter(Boolean))];
    return elements.map(el => ({
      element: el,
      label: elementLabel(el),
      backing: backingFor(targetType, v.id, el),
    }));
  };
  for (const [kind, group] of [['stock', stocks], ['flow', flows], ['auxiliary', auxiliaries], ['constant', constants]]) {
    for (const v of group) {
      const targetType = kind === 'stock' ? 'stock' : kind === 'flow' ? 'flow' : 'variable';
      variables.push({
        id: v.id,
        kind,
        kindLabel: KIND_LABEL[kind],
        name: v.name,
        units: v.units || '',
        description: v.description || '',
        equation: equationFor(v, kind),
        overrides: kind === 'constant' ? [] : overridesFor(v),
        parts: formulaParts(v, kind, formulaNames),
        min: v.min,
        max: v.max,
        subModel: subModelName(v.subModelId),
        inflows: kind === 'stock' ? flows.filter(f => f.destStockId === v.id).map(f => f.name) : [],
        outflows: kind === 'stock' ? flows.filter(f => f.sourceStockId === v.id).map(f => f.name) : [],
        backing: backingFor(targetType, v.id, null),
        elementBacking: elementBackingFor(v, targetType),
        elementCount: elementCountOf(v),
      });
    }
  }

  const causalLinks = (m.causalLinks || []).map(l => ({
    id: l.id,
    from: nameOf(l.fromId),
    to: nameOf(l.toId),
    polarity: l.polarity || '?',
    description: l.description || '',
    backing: backingFor('causal_link', l.id),
  }));

  const goals = (m.goals || []).map(g => ({
    label: g.label || elementVariableName(nameOf(g.variableId), g.element),
    variable: elementVariableName(nameOf(g.variableId), g.element),
    element: g.element || null,
    metric: g.metric || 'final',
    operator: g.operator || '',
    target: g.target,
  }));

  // The sub-models. A sub-model used to be listed as a wall of member
  // names — thirty-six of them for a real model, which is not a
  // description of anything. What a reader needs to know is what the
  // sub-model takes in, what it feeds out, and how it is put together
  // internally. That is exactly what the Phase 2 explanation engine
  // already derives (explainSubModel), so it is used rather than
  // re-derived here.
  const subModels = (m.subModels || []).map(sm => {
    const explanation = explainSubModel(m, sm.id);
    const byId = new Map();
    for (const group of [stocks, flows, auxiliaries, constants]) {
      for (const v of group) byId.set(v.id, v);
    }
    const members = explanation.members.map(mem => ({
      id: mem.id,
      name: mem.name,
      kind: mem.kind,
      kindLabel: KIND_LABEL[mem.kind] || mem.kind,
      units: mem.units || '',
      description: mem.description || '',
    }));
    return {
      id: sm.id,
      name: sm.name,
      color: sm.color || null,
      description: explanation.description || '',
      memberCount: explanation.memberCount,
      members,
      // What it takes in from outside, and what it feeds out. `via` says
      // how: an equation dependency, or a flow across the boundary.
      inputs: explanation.boundary.inputs.map(i => ({
        id: i.id, name: i.name, kind: i.kind, via: i.via, from: i.from,
      })),
      outputs: explanation.boundary.outputs.map(o => ({
        id: o.id, name: o.name, kind: o.kind, via: o.via, to: o.to,
      })),
      // The internal accumulation structure: which flow moves which stock,
      // and whether that stock is inside this sub-model or out of it.
      internalFlows: explanation.internalFlows.map(f => ({
        id: f.id, name: f.name, from: f.from, to: f.to,
        fromInside: f.fromInside, toInside: f.toInside,
      })),
      stocks: explanation.stocks.map(s => ({
        id: s.id, name: s.name, units: s.units || '',
        inflows: s.inflows.map(f => ({ name: f.name, inside: f.inside })),
        outflows: s.outflows.map(f => ({ name: f.name, inside: f.inside })),
      })),
      goals: explanation.goals.map(g => ({
        label: g.label || '', metric: g.metric || '', operator: g.operator || '', target: g.target,
      })),
      evidenceCoverage: explanation.evidenceCoverage,
      // ADR-042: a declared sub-model documents its named ports instead of
      // the boundary derived from the equations.
      interface: explanation.interface,
      ports: (explanation.ports || []).map(p => ({
        id: p.id, name: p.name, kind: p.kind, port: p.port,
        units: p.units || '', description: p.description || '',
      })),
      interfaceIssues: (explanation.interfaceIssues || []).map(i => i.message),
    };
  });

  // Coverage: how much of the model is actually backed. This is the
  // number an auditor asks for first. A variable is backed when it has
  // whole-variable backing OR any element is backed; the segment figure
  // says how many individual elements are backed.
  const totalTargets = variables.length + causalLinks.length;
  const backedTargets = variables.filter(v => v.backing.length > 0 || v.elementBacking.some(eb => eb.backing.length > 0)).length
    + causalLinks.filter(l => l.backing.length > 0).length;
  const segmentTotal = variables.reduce((n, v) => n + (v.elementCount || 0), 0);
  const segmentBacked = variables.reduce((n, v) => n + (v.elementBacking || []).filter(eb => eb.backing.length > 0).length, 0);

  // The modeller's output sections (engine/outputGroups.js): what this
  // document reports on, in the order the report uses. Only when they have
  // arranged outputs — the migrated default group would say nothing a reader
  // needs that the Variables listing below does not already say.
  const findVar = id => [...stocks, ...flows, ...auxiliaries].find(v => v.id === id);
  const outputSections = hasAuthoredSections(m)
    ? buildOutputSections(m).map(section => ({
      name: section.name,
      variables: section.variableIds
        .map(findVar)
        .filter(Boolean)
        .map(v => ({ name: v.name, units: v.units || '' })),
    }))
    : [];

  const provSummary = aiProvenanceSummary(m);
  const provItems = provSummary.total > 0 ? aiProvenanceItems(m) : [];
  const provenance = provSummary.total > 0 ? {
    summary: provSummary,
    items: provItems.slice(0, 20).map(item => ({
      name: item.name,
      kind: item.kind === 'causalLink' ? 'causal link' : item.elementKind,
      feature: item.entry.feature,
      basis: item.entry.basis,
      review: item.entry.review,
    })),
    totalItems: provItems.length,
  } : null;

  return {
    name: m.name || 'Untitled model',
    description: m.description || '',
    notes: m.notes || '',
    includesEvidence: includeEvidence,
    // The single-run Robust verdict (from robustnessFor), when the caller has a
    // run to check. Null means nothing is flagged, or no run was available.
    robustness,
    generatedAt: new Date().toISOString(),
    counts: {
      stocks: stocks.length,
      flows: flows.length,
      auxiliaries: auxiliaries.length,
      constants: constants.length,
      tableFunctions: (m.tableFunctions || []).length,
      causalLinks: causalLinks.length,
      goals: goals.length,
      evidence: evidence.length,
      assumptions: assumptions.length,
      subModels: subModels.length,
    },
    coverage: { backed: backedTargets, total: totalTargets },
    segmentCoverage: { backed: segmentBacked, total: segmentTotal },
    provenance,
    variables,
    outputSections,
    causalLinks,
    goals,
    subModels,
    evidence: evidence.map(e => ({
      id: e.id,
      name: e.name || e.id,
      type: e.type || 'data',
      description: e.description || '',
      source: e.source || '',
      strength: e.strength || '',
      dateCaptured: e.dateCaptured || '',
      // The published payload sends the count without the series.
      pointCount: (e.dataPoints || []).length || e.dataPointCount || 0,
    })),
    assumptions: assumptions.map(a => ({
      id: a.id,
      name: a.name || a.id,
      text: a.text || '',
      contested: !!a.contested,
      confidence: a.confidence || '',
    })),
  };
}

// ── Markdown ──────────────────────────────────────────────────────────────────

/**
 * Renders the documentation as Markdown — the pasteable, diffable,
 * repository-friendly form. This is what goes in a commit message, a
 * review, or an email to a colleague who does not have Loop.
 */
export function modelDocumentationMarkdown(doc) {
  if (!doc) return '';
  const ev = doc.includesEvidence !== false;
  const out = [];
  const pct = doc.coverage.total > 0
    ? Math.round((doc.coverage.backed / doc.coverage.total) * 100)
    : 0;
  const segPct = doc.segmentCoverage?.total > 0
    ? Math.round((doc.segmentCoverage.backed / doc.segmentCoverage.total) * 100)
    : 0;

  out.push(`# ${doc.name}`);
  out.push('');
  if (doc.description) {
    out.push(doc.description);
    out.push('');
  }
  out.push(`_Model documentation generated ${new Date(doc.generatedAt).toLocaleString('en-GB')}._`);
  out.push('');
  out.push('## Summary');
  out.push('');
  out.push('| | |');
  out.push('|---|---|');
  out.push(`| Stocks | ${doc.counts.stocks} |`);
  out.push(`| Flows | ${doc.counts.flows} |`);
  out.push(`| Auxiliaries | ${doc.counts.auxiliaries} |`);
  out.push(`| Constants | ${doc.counts.constants} |`);
  out.push(`| Causal links | ${doc.counts.causalLinks} |`);
  out.push(`| Goals | ${doc.counts.goals} |`);
  if (ev) {
    out.push(`| Evidence records | ${doc.counts.evidence} |`);
    out.push(`| Assumptions | ${doc.counts.assumptions} |`);
  }
  out.push(`| Sub-models | ${doc.counts.subModels} |`);
  if (ev) {
    out.push(`| Variables with backing evidence | ${doc.coverage.backed} of ${doc.coverage.total} (${pct}%) |`);
    if (doc.segmentCoverage?.total > 0) out.push(`| Segments with backing evidence | ${doc.segmentCoverage.backed} of ${doc.segmentCoverage.total} (${segPct}%) |`);
  }
  out.push('');

  if (doc.provenance?.summary?.total > 0) {
    const s = doc.provenance.summary;
    out.push('## AI provenance');
    out.push('');
    out.push(`${s.total} AI-generated item${s.total === 1 ? '' : 's'}: ${s.elements} element${s.elements === 1 ? '' : 's'}, ${s.causalLinks} causal link${s.causalLinks === 1 ? '' : 's'}.`);
    out.push(`Basis: ${s.inferred} inferred · ${s.stated} stated · ${s.unknown} unknown. Review: ${s.accepted} accepted · ${s.unreviewed} unreviewed · ${s.verified} verified.`);
    out.push('');
    for (const item of doc.provenance.items) {
      out.push(`- **${item.name}** (${item.kind}) — ${item.feature} · ${item.basis} · ${item.review}`);
    }
    if (doc.provenance.totalItems > doc.provenance.items.length) {
      out.push(`_and ${doc.provenance.totalItems - doc.provenance.items.length} more AI-tagged items._`);
    }
    out.push('');
  }

  if (doc.robustness) {
    out.push('## Robustness', '', `**${doc.robustness.stateLabel}.** ${doc.robustness.headline}`, '');
    for (const message of doc.robustness.messages.slice(0, 3)) out.push(`- ${message}`);
    if (doc.robustness.messages.length) out.push('');
    out.push('_Checked on a single run of the model. This is not the step-size comparison._', '');
  }

  if (doc.outputSections?.length > 0) {
    out.push('## Outputs');
    out.push('');
    for (const section of doc.outputSections) {
      out.push(`### ${section.name || 'Untitled section'}`);
      out.push('');
      if (section.variables.length === 0) {
        out.push('_No variables._');
      } else {
        for (const v of section.variables) out.push(`- ${v.name}${v.units ? ` (${v.units})` : ''}`);
      }
      out.push('');
    }
  }

  if (doc.subModels.length > 0) {
    out.push('## Sub-models');
    out.push('');
    for (const sm of doc.subModels) {
      out.push(`### ${sm.name}`);
      out.push('');
      if (sm.description) {
        out.push(sm.description);
        out.push('');
      }
      out.push(`${sm.memberCount} element${sm.memberCount === 1 ? '' : 's'}.`);
      out.push('');
      if (sm.interface === 'declared') {
        out.push('**Interface:** declared. Everything that crosses its boundary goes through these ports.');
        out.push('');
        for (const group of PORT_GROUPS) {
          const list = sm.ports.filter(p => p.port === group.port);
          if (!list.length) continue;
          out.push(`**${group.title}** (${list.length}):`);
          out.push('');
          for (const p of list) {
            out.push(`- ${p.name}${p.units ? ` (${p.units})` : ''}${p.description ? ` — ${p.description}` : ''}`);
          }
          out.push('');
        }
        if (sm.interfaceIssues.length) {
          out.push(`**Boundary warnings** (${sm.interfaceIssues.length}):`);
          out.push('');
          for (const msg of sm.interfaceIssues) out.push(`- ${msg}`);
          out.push('');
        }
      }
      if (sm.interface !== 'declared' && sm.inputs.length) {
        out.push(`**Takes in from outside** (${sm.inputs.length}):`);
        out.push('');
        for (const i of sm.inputs) {
          out.push(`- ${i.name} — ${i.via === 'flow' ? 'a flow across the boundary' : `read by ${i.from}`}`);
        }
        out.push('');
      }
      if (sm.interface !== 'declared' && sm.outputs.length) {
        out.push(`**Feeds out** (${sm.outputs.length}):`);
        out.push('');
        for (const o of sm.outputs) {
          out.push(`- ${o.name} — ${o.via === 'flow' ? 'a flow across the boundary' : `read by ${o.to}`}`);
        }
        out.push('');
      }
      if (sm.internalFlows.length) {
        out.push('**How it is put together internally:**');
        out.push('');
        for (const f of sm.internalFlows) {
          const from = f.from ? `${f.from}${f.fromInside ? '' : ' (outside)'}` : '—';
          const to = f.to ? `${f.to}${f.toInside ? '' : ' (outside)'}` : '—';
          out.push(`- ${f.name}: ${from} → ${to}`);
        }
        out.push('');
      }
      if (sm.goals.length) {
        out.push(`**Goals it is measured against:** ${sm.goals.map(g => `${g.label || '(unnamed)'} ${g.metric} ${g.operator} ${g.target}`).join('; ')}`);
        out.push('');
      }
      if (ev) {
        out.push(`**Backing evidence:** ${sm.evidenceCoverage.backed} of ${sm.evidenceCoverage.total} members.`);
        out.push('');
      }
      out.push('**Members:**');
      out.push('');
      for (const mem of sm.members) {
        out.push(`- ${mem.name} (${mem.kindLabel}${mem.units ? `, ${mem.units}` : ''})${mem.description ? ` — ${mem.description}` : ''}`);
      }
      out.push('');
    }
  }

  out.push('## Variables');
  out.push('');
  let currentKind = null;
  for (const v of doc.variables) {
    if (v.kind !== currentKind) {
      currentKind = v.kind;
      out.push(`### ${KIND_LABEL[currentKind]}s`);
      out.push('');
    }
    out.push(`#### ${v.name}${v.units ? ` (${v.units})` : ''}`);
    out.push('');
    if (v.description) {
      out.push(v.description);
      out.push('');
    }
    if (v.equation) out.push(`- **${v.kind === 'constant' ? 'Value' : v.kind === 'stock' ? 'Initial' : 'Equation'}:** \`${v.equation}\``);
    if (v.overrides?.length) {
      for (const o of v.overrides) out.push(`- **Per-element equation — ${o.elementLabel}:** \`${o.equation}\``);
    }
    if (v.min !== undefined && v.min !== null) out.push(`- **Minimum:** ${v.min}`);
    if (v.max !== undefined && v.max !== null) out.push(`- **Maximum:** ${v.max}`);
    if (v.inflows.length) out.push(`- **Inflows:** ${v.inflows.join(', ')}`);
    if (v.outflows.length) out.push(`- **Outflows:** ${v.outflows.join(', ')}`);
    if (v.subModel) out.push(`- **Sub-model:** ${v.subModel}`);
    if (v.parts) {
      out.push('', '**Parts:**', '', '```', ...v.parts, '```');
    }
    if (!ev) {
      // Not shown to this reader — say nothing rather than "none".
    } else {
      const elementBacking = (v.elementBacking || []).filter(eb => eb.backing.length > 0);
      if (v.backing.length === 0 && elementBacking.length === 0) {
        out.push('- **Backing:** _none recorded_');
      } else {
        for (const b of v.backing) {
          const label = b.recordType === 'evidence' ? 'Evidence' : 'Assumption';
          out.push(`- **${label} ${b.name}:** ${mdWithLinks(b.detail)}`);
        }
        for (const eb of elementBacking) {
          for (const b of eb.backing) {
            const label = b.recordType === 'evidence' ? 'Evidence' : 'Assumption';
            out.push(`- **${label} ${b.name} — ${eb.label}:** ${mdWithLinks(b.detail)}`);
          }
        }
      }
    }
    out.push('');
  }

  if (doc.causalLinks.length > 0) {
    out.push('## Causal links');
    out.push('');
    out.push(ev ? '| From | To | Polarity | Backing |' : '| From | To | Polarity |');
    out.push(ev ? '|---|---|---|---|' : '|---|---|---|');
    for (const l of doc.causalLinks) {
      const backing = l.backing.length ? l.backing.map(b => b.recordType === 'evidence' ? 'Evidence' : 'Assumption').join(', ') : '_none_';
      out.push(ev ? `| ${l.from} | ${l.to} | ${l.polarity} | ${backing} |` : `| ${l.from} | ${l.to} | ${l.polarity} |`);
    }
    out.push('');
  }

  if (doc.goals.length > 0) {
    out.push('## Goals');
    out.push('');
    for (const g of doc.goals) {
      out.push(`- **${g.label}** — ${g.variable} ${g.metric} ${g.operator} ${g.target}`);
    }
    out.push('');
  }

  if (doc.evidence.length > 0) {
    out.push('## Evidence');
    out.push('');
    for (const e of doc.evidence) {
      const bits = [e.description];
      if (e.source) bits.push(`— ${mdWithLinks(e.source)}`);
      if (e.dateCaptured) bits.push(`(captured ${e.dateCaptured})`);
      if (e.pointCount) bits.push(`(${e.pointCount} data point${e.pointCount === 1 ? '' : 's'})`);
      out.push(`- **${e.name}** (${e.type})${e.description ? ` — ${bits.filter(Boolean).join(' ')}` : ''}`);
    }
    out.push('');
  }

  if (doc.assumptions.length > 0) {
    out.push('## Assumptions');
    out.push('');
    for (const a of doc.assumptions) {
      const bits = [a.text];
      if (a.contested) bits.push('**(contested)**');
      if (a.confidence) bits.push(`(confidence: ${a.confidence})`);
      out.push(`- **${a.name}**${a.text ? ` — ${bits.filter(Boolean).join(' ')}` : ''}`);
    }
    out.push('');
  }

  if (doc.notes) {
    out.push('## Notes');
    out.push('');
    out.push(doc.notes);
    out.push('');
  }

  return out.join('\n');
}

// ── HTML ──────────────────────────────────────────────────────────────────────

/**
 * Renders the documentation as a printable HTML document.
 *
 * This is the "model documentation report" the August 2026 review asked
 * for as FN-22 — a per-variable listing enriched with evidence backing,
 * in a form that can be put in front of someone who did not build the
 * model.
 */
export function modelDocumentationHtml(doc) {
  if (!doc) return '';
  const ev = doc.includesEvidence !== false;
  const pct = doc.coverage.total > 0
    ? Math.round((doc.coverage.backed / doc.coverage.total) * 100)
    : 0;
  const segPct = doc.segmentCoverage?.total > 0
    ? Math.round((doc.segmentCoverage.backed / doc.segmentCoverage.total) * 100)
    : 0;

  const backingCell = (backing) => {
    if (!backing.length) return '<em>none recorded</em>';
    return backing.map(b => {
      const label = b.recordType === 'evidence' ? 'Evidence' : 'Assumption';
      return `<strong>${label} ${esc(b.name)}:</strong> ${escWithLinks(b.detail)}`;
    }).join('<br>');
  };

  const variableSections = [];
  let currentKind = null;
  for (const v of doc.variables) {
    if (v.kind !== currentKind) {
      currentKind = v.kind;
      variableSections.push(`<h3>${esc(KIND_LABEL[currentKind])}s</h3>`);
    }
    const rows = [];
    if (v.equation) rows.push([v.kind === 'stock' ? 'Initial' : v.kind === 'constant' ? 'Value' : 'Equation', `<code>${esc(v.equation)}</code>`]);
    if (v.overrides?.length) {
      rows.push(['Per-element equations', v.overrides.map(o => `${esc(o.elementLabel)}: <code>${esc(o.equation)}</code>`).join('<br>')]);
    }
    if (v.units) rows.push(['Units', esc(v.units)]);
    if (v.min !== undefined && v.min !== null) rows.push(['Minimum', esc(v.min)]);
    if (v.max !== undefined && v.max !== null) rows.push(['Maximum', esc(v.max)]);
    if (v.inflows.length) rows.push(['Inflows', esc(v.inflows.join(', '))]);
    if (v.outflows.length) rows.push(['Outflows', esc(v.outflows.join(', '))]);
    if (v.subModel) rows.push(['Sub-model', esc(v.subModel)]);

    const elementBacking = (v.elementBacking || []).filter(eb => eb.backing.length > 0);
    const wholeBackingHtml = (v.backing.length || elementBacking.length === 0)
      ? `<div class="backing"><strong>Backing:</strong> ${backingCell(v.backing)}</div>`
      : '';

    variableSections.push(`
      <div class="var">
        <h4>${esc(v.name)}</h4>
        ${v.description ? `<p class="desc">${esc(v.description)}</p>` : ''}
        ${rows.length ? `<table class="meta">${rows.map(([k, val]) => `<tr><th>${esc(k)}</th><td>${val}</td></tr>`).join('')}</table>` : ''}
        ${v.parts ? `<div class="parts"><strong>Parts:</strong><pre>${esc(v.parts.join('\n'))}</pre></div>` : ''}
        ${ev ? `${wholeBackingHtml}${elementBacking.map(eb => `<div class="backing"><strong>Backing — ${esc(eb.label)}:</strong> ${backingCell(eb.backing)}</div>`).join('')}` : ''}
      </div>`);
  }

  const provenanceHtml = doc.provenance?.summary?.total > 0
    ? `<h2>AI provenance</h2>${(() => {
      const s = doc.provenance.summary;
      const items = doc.provenance.items.map(item => `<li><strong>${esc(item.name)}</strong> <span class="sub">(${esc(item.kind)})</span> — ${esc(item.feature)} · ${esc(item.basis)} · ${esc(item.review)}</li>`).join('');
      const more = doc.provenance.totalItems > doc.provenance.items.length
        ? `<p class="sub">and ${doc.provenance.totalItems - doc.provenance.items.length} more AI-tagged items.</p>` : '';
      return `<p>${s.total} AI-generated item${s.total === 1 ? '' : 's'}: ${s.elements} element${s.elements === 1 ? '' : 's'}, ${s.causalLinks} causal link${s.causalLinks === 1 ? '' : 's'}. Basis: ${s.inferred} inferred · ${s.stated} stated · ${s.unknown} unknown. Review: ${s.accepted} accepted · ${s.unreviewed} unreviewed · ${s.verified} verified.</p><ul>${items}</ul>${more}`;
    })()}`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${esc(doc.name)} — Model Documentation</title>
<style>
  body { font-family: 'Segoe UI', Arial, sans-serif; color: #222; margin: 0; }
  .page { max-width: 800px; margin: 0 auto; padding: 40px; }
  h1 { color: #1A252F; margin-bottom: 4px; }
  h2 { color: #2C3E50; border-bottom: 2px solid #E8E8E8; padding-bottom: 8px; margin-top: 32px; }
  h3 { color: #2C3E50; margin-top: 24px; }
  h4 { margin: 0 0 4px; font-size: 15px; }
  .sub { color: #777; font-size: 13px; font-style: italic; }
  table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 13px; }
  th { background: #F5F6FA; text-align: left; padding: 8px; border: 1px solid #ddd; }
  td { padding: 8px; border: 1px solid #ddd; vertical-align: top; }
  .var { border: 1px solid #E4E4E4; border-radius: 6px; padding: 12px 14px; margin: 10px 0; page-break-inside: avoid; }
  .var .desc { margin: 4px 0 8px; font-size: 13px; }
  .var table.meta { margin: 6px 0; }
  .var table.meta th { width: 130px; }
  .backing { font-size: 12px; color: #444; margin-top: 6px; }
  .parts { font-size: 12px; color: #444; margin-top: 6px; }
  .parts pre { margin: 4px 0 0; padding: 8px; background: #F5F6FA; border-radius: 4px; font-size: 11px; line-height: 1.5; white-space: pre-wrap; }
  .notes { font-size: 13px; line-height: 1.6; }
  .notes h1, .notes h2, .notes h3 { margin: 12px 0 4px; }
  .notes p { margin: 4px 0; }
  .notes ul, .notes ol { margin: 4px 0 4px 20px; padding: 0; }
  .notes table { width: auto; }
  code { background: #F5F6FA; padding: 1px 5px; border-radius: 3px; font-size: 12px; }
  .cover { text-align: center; padding: 40px 0 24px; }
  @media print { .page { padding: 16px; } h2 { page-break-after: avoid; } }
</style>
</head>
<body>
<div class="page">

<div class="cover">
  <h1>${esc(doc.name)}</h1>
  <p style="font-size:18px;color:#555;margin:4px 0;">Model Documentation</p>
  ${doc.description ? `<p>${esc(doc.description)}</p>` : ''}
  <p class="sub">Generated ${esc(new Date(doc.generatedAt).toLocaleString('en-GB'))}${ev ? ` · ${doc.coverage.backed} of ${doc.coverage.total} variables backed (${pct}%)` : ''}</p>
</div>

<h2>1. Summary</h2>
<table>
  <tr><th>Stocks</th><td>${doc.counts.stocks}</td><th>Flows</th><td>${doc.counts.flows}</td></tr>
  <tr><th>Auxiliaries</th><td>${doc.counts.auxiliaries}</td><th>Constants</th><td>${doc.counts.constants}</td></tr>
  <tr><th>Causal links</th><td>${doc.counts.causalLinks}</td><th>Goals</th><td>${doc.counts.goals}</td></tr>
  ${ev ? `<tr><th>Evidence records</th><td>${doc.counts.evidence}</td><th>Assumptions</th><td>${doc.counts.assumptions}</td></tr>
  <tr><th>Sub-models</th><td>${doc.counts.subModels}</td><th>Variables backed</th><td>${doc.coverage.backed} of ${doc.coverage.total} (${pct}%)</td></tr>${doc.segmentCoverage?.total > 0 ? `<tr><th>Segments backed</th><td>${doc.segmentCoverage.backed} of ${doc.segmentCoverage.total} (${segPct}%)</td></tr>` : ''}` : `<tr><th>Sub-models</th><td>${doc.counts.subModels}</td><th></th><td></td></tr>`}
</table>

${provenanceHtml}

${doc.robustness ? `<h2>Robustness</h2><div style="border-left:4px solid ${doc.robustness.state === 'problem' ? '#b91c1c' : '#b7791f'};padding:6px 10px;margin:8px 0;"><strong>${esc(doc.robustness.stateLabel)}.</strong> ${esc(doc.robustness.headline)}${doc.robustness.messages.slice(0, 3).map(m => `<div class="sub">${esc(m)}</div>`).join('')}<div class="sub">Checked on a single run of the model. This is not the step-size comparison.</div></div>` : ''}

${doc.outputSections?.length > 0 ? `<h2>Outputs</h2>${doc.outputSections.map(section => `
  <div class="var">
    <h3>${esc(section.name || 'Untitled section')}</h3>
    ${section.variables.length === 0
      ? '<p class="sub">No variables.</p>'
      : `<ul>${section.variables.map(v => `<li>${esc(v.name)}${v.units ? ` <span class="sub">(${esc(v.units)})</span>` : ''}</li>`).join('')}</ul>`}
  </div>`).join('')}` : ''}

${doc.subModels.length > 0 ? `<h2>2. Sub-models</h2>${doc.subModels.map(sm => {
  const boundaryVia = i => (i.via === 'flow' ? 'a flow across the boundary' : `read by ${i.from || i.to}`);
  return `
  <div class="var">
    <h3>${esc(sm.name)}</h3>
    ${sm.description ? `<p class="desc">${esc(sm.description)}</p>` : ''}
    <p class="sub">${sm.memberCount} element${sm.memberCount === 1 ? '' : 's'}</p>
    ${sm.interface === 'declared' ? `<p><strong>Interface:</strong> declared. Everything that crosses its boundary goes through these ports.</p>${PORT_GROUPS.map(group => {
      const list = sm.ports.filter(p => p.port === group.port);
      return list.length ? `<p><strong>${group.title}</strong> (${list.length}): ${list.map(p => `${esc(p.name)}${p.units ? ` <span class="sub">(${esc(p.units)})</span>` : ''}`).join('; ')}</p>` : '';
    }).join('')}${sm.interfaceIssues.length ? `<p><strong>Boundary warnings</strong> (${sm.interfaceIssues.length}): ${sm.interfaceIssues.map(esc).join('; ')}</p>` : ''}` : ''}
    ${sm.interface !== 'declared' && sm.inputs.length ? `<p><strong>Takes in from outside</strong> (${sm.inputs.length}): ${sm.inputs.map(i => `${esc(i.name)} <span class="sub">(${esc(boundaryVia(i))})</span>`).join('; ')}</p>` : ''}
    ${sm.interface !== 'declared' && sm.outputs.length ? `<p><strong>Feeds out</strong> (${sm.outputs.length}): ${sm.outputs.map(o => `${esc(o.name)} <span class="sub">(${esc(boundaryVia(o))})</span>`).join('; ')}</p>` : ''}
    ${sm.internalFlows.length ? `<p><strong>How it is put together internally</strong></p><table class="meta"><tr><th>Flow</th><th>From</th><th>To</th></tr>${sm.internalFlows.map(f => `<tr><td>${esc(f.name)}</td><td>${esc(f.from || '—')}${f.fromInside ? '' : ' <span class="sub">(outside)</span>'}</td><td>${esc(f.to || '—')}${f.toInside ? '' : ' <span class="sub">(outside)</span>'}</td></tr>`).join('')}</table>` : ''}
    ${sm.goals.length ? `<p><strong>Goals it is measured against:</strong> ${sm.goals.map(g => esc(`${g.label || '(unnamed)'} ${g.metric} ${g.operator} ${g.target}`)).join('; ')}</p>` : ''}
    ${ev ? `<p class="sub">Backing evidence: ${sm.evidenceCoverage.backed} of ${sm.evidenceCoverage.total} members.</p>` : ''}
    <table class="meta"><tr><th>Member</th><th>Kind</th><th>Units</th><th>Description</th></tr>${sm.members.map(mem => `<tr><td>${esc(mem.name)}</td><td>${esc(mem.kindLabel)}</td><td>${esc(mem.units)}</td><td>${esc(mem.description)}</td></tr>`).join('')}</table>
  </div>`;
}).join('')}` : ''}

<h2>${doc.subModels.length > 0 ? 3 : 2}. Variables</h2>
${variableSections.join('')}

${doc.causalLinks.length > 0 ? `<h2>${doc.subModels.length > 0 ? 4 : 3}. Causal links</h2><table><tr><th>From</th><th>To</th><th>Polarity</th>${ev ? '<th>Backing</th>' : ''}</tr>${doc.causalLinks.map(l => `<tr><td>${esc(l.from)}</td><td>${esc(l.to)}</td><td>${esc(l.polarity)}</td>${ev ? `<td>${backingCell(l.backing)}</td>` : ''}</tr>`).join('')}</table>` : ''}

${doc.goals.length > 0 ? `<h2>Goals</h2><table><tr><th>Goal</th><th>Variable</th><th>Metric</th><th>Target</th></tr>${doc.goals.map(g => `<tr><td>${esc(g.label)}</td><td>${esc(g.variable)}</td><td>${esc(g.metric)}</td><td>${esc(g.operator)} ${esc(g.target)}</td></tr>`).join('')}</table>` : ''}

${doc.evidence.length > 0 ? `<h2>Evidence</h2><table><tr><th>Name</th><th>Type</th><th>Description</th><th>Source</th><th>Captured</th></tr>${doc.evidence.map(e => `<tr><td>${esc(e.name)}</td><td>${esc(e.type)}</td><td>${esc(e.description)}</td><td>${escWithLinks(e.source)}</td><td>${esc(e.dateCaptured)}</td></tr>`).join('')}</table>` : ''}

${doc.assumptions.length > 0 ? `<h2>Assumptions</h2><table><tr><th>Name</th><th>Assumption</th><th>Status</th><th>Confidence</th></tr>${doc.assumptions.map(a => `<tr><td>${esc(a.name)}</td><td>${esc(a.text)}</td><td>${a.contested ? 'Contested' : '—'}</td><td>${esc(a.confidence)}</td></tr>`).join('')}</table>` : ''}

${doc.notes ? `<h2>Notes</h2><div class="notes">${markdownToHtml(doc.notes)}</div>` : ''}

</div>
</body>
</html>`;
}
