// The Interview presenter for MCP: takes the assistant's conceptual draft
// and returns the same kind of picture Loop's Interview tab builds (elements,
// causal links, loops, boundary, dynamic hypothesis, stated/inferred counts)
// without turning it into a formal stock-and-flow model yet.
//
// Pure presentation: it saves nothing. The assistant calls this after each
// turn so the person can review/correct the picture, then formalises only
// after they confirm.

import {
  draftElementList,
  draftLoops,
  normaliseDraftRole,
} from '../../src/llm/interview/formalisation.js';
import {
  draftGaps,
  draftNeedsCheck,
  draftReadiness,
  loopSentence,
} from '../../src/llm/interview/draftReading.js';
import { ToolError, asJson } from './tools.js';

const STRATEGY_LABELS = {
  reference_mode_first: 'Reference mode first',
  causal_mapping: 'Causal mapping',
  structural_iceberg: 'Structural / iceberg',
};

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => (value == null ? '' : String(value).trim());
const array = value => (Array.isArray(value) ? value : []);
const validBasis = value => (value === 'stated' || value === 'inferred' ? value : 'unknown');
const validPolarity = value => (value === '+' || value === '-' ? value : 'unknown');
const validDelay = value => (value === 'short' || value === 'long' ? value : 'none');

function parseDraft(input) {
  let draft = input;
  if (typeof draft === 'string') {
    try { draft = JSON.parse(draft); }
    catch (error) { throw new ToolError(`The interview draft isn't valid JSON: ${error.message}`); }
  }
  if (!isObject(draft)) {
    throw new ToolError('Give `draft` as a conceptual Interview draft object (variables, causalLinks, boundary, dynamicHypothesis, ...).');
  }
  return draft;
}

export function normaliseConceptualDraft(input) {
  const raw = parseDraft(input);
  const issues = [];
  const variables = [];
  const variableIds = new Set();
  for (const [index, item] of array(raw.variables).entries()) {
    if (!isObject(item)) {
      issues.push(`variables[${index}] was not an object and was ignored.`);
      continue;
    }
    const id = text(item.id);
    if (!id) {
      issues.push(`variables[${index}] has no id and was ignored.`);
      continue;
    }
    if (variableIds.has(id)) {
      issues.push(`Duplicate variable id "${id}"; only the first was kept.`);
      continue;
    }
    variableIds.add(id);
    const role = normaliseDraftRole(item.role || item.type);
    const entry = {
      id,
      name: text(item.name) || id,
      description: text(item.description),
      role,
      basis: validBasis(item.basis),
    };
    if (text(item.units)) entry.units = text(item.units);
    if (item.value !== undefined && item.value !== null && item.value !== '') entry.value = item.value;
    variables.push(entry);
  }

  const causalLinks = [];
  const linkIds = new Set();
  for (const [index, item] of array(raw.causalLinks).entries()) {
    if (!isObject(item)) {
      issues.push(`causalLinks[${index}] was not an object and was ignored.`);
      continue;
    }
    const id = text(item.id) || `link_${index + 1}`;
    if (linkIds.has(id)) {
      issues.push(`Duplicate causal link id "${id}"; only the first was kept.`);
      continue;
    }
    linkIds.add(id);
    const fromId = text(item.fromId);
    const toId = text(item.toId);
    if (!fromId || !toId) {
      issues.push(`Causal link "${id}" needs both fromId and toId and was ignored.`);
      continue;
    }
    if (fromId === toId) {
      issues.push(`Causal link "${id}" connects "${fromId}" to itself and was ignored.`);
      continue;
    }
    if (!variableIds.has(fromId) || !variableIds.has(toId)) {
      const missing = !variableIds.has(fromId) ? fromId : toId;
      issues.push(`Causal link "${id}" references unknown element "${missing}" and was ignored.`);
      continue;
    }
    const entry = {
      id, fromId, toId,
      polarity: validPolarity(item.polarity),
      delay: validDelay(item.delay),
      basis: validBasis(item.basis),
    };
    if (typeof item.confidence === 'number' && Number.isFinite(item.confidence)) entry.confidence = item.confidence;
    causalLinks.push(entry);
  }

  const boundaryRaw = isObject(raw.boundary) ? raw.boundary : {};
  const boundary = {
    inside: text(boundaryRaw.inside),
    outside: text(boundaryRaw.outside),
    leftOut: text(boundaryRaw.leftOut),
  };
  const dynamicHypothesis = text(raw.dynamicHypothesis);
  const purpose = text(raw.purpose);

  const records = (rawValue, prefix, fields) => array(rawValue).filter(isObject).map((item, index) => {
    const entry = { id: text(item.id) || `${prefix}_${index + 1}` };
    for (const field of fields) {
      if (field === 'confidence' || field === 'strength' || field === 'target') {
        if (typeof item[field] === 'number' && Number.isFinite(item[field])) entry[field] = item[field];
      } else if (field === 'contested') {
        entry[field] = Boolean(item[field]);
      } else {
        entry[field] = text(item[field]);
      }
    }
    return entry;
  });

  const referenceModes = records(raw.referenceModes, 'ref', ['variableId', 'description', 'trendSketch']);
  const goals = records(raw.goals, 'goal', ['label', 'variableId', 'metric', 'operator', 'target']);
  const assumptions = records(raw.assumptions, 'assumption', ['name', 'text', 'contested', 'confidence']);
  const evidence = records(raw.evidence, 'evidence', ['name', 'type', 'description', 'source', 'strength', 'dateCaptured']);
  const backingLinks = array(raw.backingLinks).filter(isObject).map((item, index) => ({
    id: text(item.id) || `backing_${index + 1}`,
    recordType: text(item.recordType),
    recordId: text(item.recordId),
    targetType: text(item.targetType),
    targetId: text(item.targetId),
  }));
  const openQuestions = records(raw.openQuestions, 'question', ['text']);

  for (const record of referenceModes) {
    if (record.variableId && !variableIds.has(record.variableId)) {
      issues.push(`Reference mode "${record.id}" refers to unknown variable "${record.variableId}".`);
    }
  }
  for (const goal of goals) {
    if (goal.variableId && !variableIds.has(goal.variableId)) {
      issues.push(`Goal "${goal.id}" refers to unknown variable "${goal.variableId}".`);
    }
  }
  const missingDescriptions = variables.filter(variable => !variable.description).length;
  if (missingDescriptions > 0) {
    issues.push(`${missingDescriptions} element${missingDescriptions === 1 ? ' has' : 's have'} no description.`);
  }
  const missingBasis = variables.filter(variable => variable.basis === 'unknown').length
    + causalLinks.filter(link => link.basis === 'unknown').length;
  if (missingBasis > 0) {
    issues.push(`${missingBasis} item${missingBasis === 1 ? ' has' : 's have'} no stated/inferred basis.`);
  }

  const draft = {
    variables,
    causalLinks,
    boundary,
    dynamicHypothesis,
    purpose,
    referenceModes,
    goals,
    evidence,
    assumptions,
    backingLinks,
    openQuestions,
  };
  return { raw, draft, issues };
}

function countBasis(items) {
  return {
    stated: items.filter(item => item.basis === 'stated').length,
    inferred: items.filter(item => item.basis === 'inferred').length,
    unknown: items.filter(item => item.basis !== 'stated' && item.basis !== 'inferred').length,
  };
}

function clipList(values, cap = 10) {
  if (!values.length) return '(none yet)';
  const shown = values.slice(0, cap);
  const rest = values.length - shown.length;
  return `${shown.join('; ')}${rest > 0 ? `; … ${rest} more` : ''}`;
}

export function presentInterviewDraft(args = {}) {
  const { raw, draft, issues } = normaliseConceptualDraft(args.draft);
  const elements = draftElementList(draft).map(element => ({
    ...element,
    basis: element.basis || 'unknown',
  }));
  const loops = draftLoops(draft, { limit: 20 });
  const variableName = new Map(elements.map(element => [element.id, element.name]));
  const elementBasis = countBasis(elements);
  const linkBasis = countBasis(draft.causalLinks);
  const strategy = STRATEGY_LABELS[args.strategy] || null;
  const name = text(raw.name) || null;

  const summary = {
    elements: elements.length,
    causalLinks: draft.causalLinks.length,
    loops: loops.length,
    statedElements: elementBasis.stated,
    inferredElements: elementBasis.inferred,
    unknownBasisElements: elementBasis.unknown,
    statedLinks: linkBasis.stated,
    inferredLinks: linkBasis.inferred,
    unknownBasisLinks: linkBasis.unknown,
    referenceModes: draft.referenceModes.length,
    goals: draft.goals.length,
    assumptions: draft.assumptions.length,
    evidence: draft.evidence.length,
    openQuestions: draft.openQuestions.length,
  };

  const reading = {
    loopSentences: loops.map(loop => ({ id: loop.id, sentence: loopSentence(loop) })),
    needsCheck: draftNeedsCheck(draft),
    gaps: draftGaps(draft),
    readiness: draftReadiness(draft),
  };

  if (args.format === 'json') {
    return asJson({
      ok: true,
      name,
      strategy,
      boundary: draft.boundary,
      dynamicHypothesis: draft.dynamicHypothesis,
      draft,
      elements,
      loops,
      reading,
      summary,
      issues,
    });
  }

  const lines = [];
  lines.push(`Interview conceptual draft${name ? ` — ${name}` : ''}${strategy ? ` — ${strategy}` : ''}`);
  lines.push('This is a conceptual picture, not a runnable model. Review it with the person, correcting or removing anything wrong, before formalising it into Loop.');
  lines.push('');
  lines.push('Purpose (the question or decision this is for)');
  lines.push(`  ${draft.purpose || 'not yet stated'}`);
  lines.push('');
  lines.push('Boundary');
  lines.push(`  Inside: ${draft.boundary.inside || 'not set'}`);
  lines.push(`  Outside: ${draft.boundary.outside || 'not set'}`);
  lines.push(`  Left out: ${draft.boundary.leftOut || 'not set'}`);
  lines.push('');
  lines.push('Dynamic hypothesis');
  lines.push(`  ${draft.dynamicHypothesis || 'not yet stated'}`);
  lines.push('');
  lines.push(`Elements (${summary.elements}: ${summary.statedElements} stated, ${summary.inferredElements} inferred${summary.unknownBasisElements ? `, ${summary.unknownBasisElements} unknown` : ''})`);
  if (!elements.length) lines.push('  (none yet)');
  for (const element of elements) {
    const role = element.role === 'outside' ? 'Outside input' : element.roleLabel;
    const value = element.value !== undefined ? ` · value ${element.value}` : '';
    const units = element.units ? ` ${element.units}` : '';
    lines.push(`  - ${element.name} [${element.id}] — ${role} · ${element.basis}${units ? ` · ${units}` : ''}${value}`);
    lines.push(`      ${element.description || '(no description yet)'}`);
  }
  lines.push('');
  lines.push(`Causal links (${summary.causalLinks}: ${summary.statedLinks} stated, ${summary.inferredLinks} inferred${summary.unknownBasisLinks ? `, ${summary.unknownBasisLinks} unknown` : ''})`);
  if (!draft.causalLinks.length) lines.push('  (none yet)');
  for (const link of draft.causalLinks) {
    const delay = link.delay && link.delay !== 'none' ? ` · ${link.delay} delay` : '';
    lines.push(`  - ${variableName.get(link.fromId) || link.fromId} → ${variableName.get(link.toId) || link.toId} [${link.id}] — polarity ${link.polarity} · ${link.basis}${delay}`);
  }
  lines.push('');
  lines.push(`Loops${loops.length >= 20 ? ' (first 20)' : ''} (${loops.length})`);
  if (!loops.length) lines.push('  (no closed loops yet)');
  for (const loop of loops) {
    const kind = loop.kind === 'unknown' ? 'polarity unresolved' : loop.kind;
    const inferred = loop.inferredCount ? ` · ${loop.inferredCount} inferred link${loop.inferredCount === 1 ? '' : 's'}` : '';
    const sign = loop.unknownSign ? ' · sign unresolved' : '';
    lines.push(`  - ${loop.id} (${kind}): ${loop.signedChain}${inferred}${sign}`);
    lines.push(`      ${loopSentence(loop)}`);
  }
  lines.push('');
  lines.push(`Reference modes (${summary.referenceModes})`);
  if (!draft.referenceModes.length) lines.push('  (none yet)');
  for (const mode of draft.referenceModes) {
    const target = mode.variableId ? ` (${variableName.get(mode.variableId) || mode.variableId})` : '';
    lines.push(`  - ${mode.description || mode.trendSketch || mode.id}${target}`);
  }
  lines.push('');
  lines.push(`Goals (${summary.goals})`);
  if (!draft.goals.length) lines.push('  (none yet)');
  for (const goal of draft.goals) {
    const target = goal.variableId ? ` (${variableName.get(goal.variableId) || goal.variableId})` : '';
    lines.push(`  - ${goal.label || goal.id}${target} — ${goal.metric || '?'} ${goal.operator || '?'} ${goal.target ?? '?'}`);
  }
  lines.push('');
  lines.push(`Assumptions (${summary.assumptions})`);
  lines.push(`  ${clipList(draft.assumptions.map(a => `${a.name || a.id}: ${a.text || '(no text)'}`))}`);
  lines.push('');
  lines.push(`Evidence (${summary.evidence})`);
  lines.push(`  ${clipList(draft.evidence.map(e => `${e.name || e.id}: ${e.description || e.source || '(no description)'}`))}`);
  lines.push('');
  lines.push(`Open questions (${summary.openQuestions})`);
  lines.push(`  ${clipList(draft.openQuestions.map(q => q.text || q.id))}`);
  lines.push('');
  lines.push('Needs your check (inferred by the assistant, or sign not settled)');
  const check = reading.needsCheck;
  if (!check.count) lines.push('  (nothing)');
  for (const element of check.elements) lines.push(`  - Element "${element.name}" was inferred, not stated.`);
  for (const link of check.links) {
    const why = link.unknownSign ? 'sign not settled' : 'inferred, not stated';
    lines.push(`  - ${variableName.get(link.fromId) || link.fromId} → ${variableName.get(link.toId) || link.toId}: ${why}.`);
  }
  lines.push('');
  lines.push('Gaps (nudges, never gates)');
  if (!reading.gaps.length) lines.push('  (none)');
  for (const gap of reading.gaps) lines.push(`  - ${gap}`);
  lines.push('');
  lines.push(`Ready to confirm: ${reading.readiness.coreMet ? 'yes, the core items are there' : 'not yet'}${reading.readiness.open.length ? ` (still open: ${reading.readiness.open.join(', ')})` : ''}`);
  if (issues.length) {
    lines.push('');
    lines.push('Issues to check');
    for (const issue of issues) lines.push(`  - ${issue}`);
  }
  lines.push('');
  lines.push(reading.readiness.coreMet
    ? 'Next: show this back in plain words, then offer to check the picture with the person. Do not formalise into a model until they confirm it.'
    : 'Next: show this back and ask ONE question that closes the first open gap above (follow up their last answer first). Do not formalise into a model until they confirm this picture.');
  return lines.join('\n');
}
