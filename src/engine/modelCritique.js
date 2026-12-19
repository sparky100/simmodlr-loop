// Model critique against the system dynamics method: the facts a reviewer
// needs to say whether a model is built the way the method asks, grouped by
// the method's own questions, each fact with a stable id.
//
// Deterministic and pure. It adds nothing the app does not already know: the
// design review (boundary, reference mode, structure), the assessor's own
// findings (runnability, units, step size, evidence), and which loop was in
// charge when a loop analysis is supplied. The only new facts are two the
// others do not state: how many variables declare no units, and the loop
// results worded as findings. The plain-English critique
// (src/llm/modelCritiqueNarration.js) may only word and cite these ids.
//
// Sections follow the method, in the order a modeller works:
//   purpose     what question does the model answer, and what counts as good
//   boundary    what is inside, what is fed in from outside
//   reference   what pattern of behaviour must the model reproduce
//   hypothesis  the stocks, flows and feedback that are meant to produce it
//   behaviour   which loops actually drove the run
//   testing     does it run, are units and step size sound, is anything behind it

import { designReviewFacts } from './designReview.js';
import { loopRanking, groupByDesignLoop } from './loopDominanceSummary.js';
import { computeLoopDominance } from './loopDominance.js';

export const CRITIQUE_SECTIONS = [
  { key: 'purpose', title: 'Purpose', question: 'Is the question the model answers written down, with a goal?' },
  { key: 'boundary', title: 'Boundary', question: 'Is it clear what is inside the model and what is fed in?' },
  { key: 'reference', title: 'Reference mode', question: 'Is there a pattern of behaviour the model must reproduce?' },
  { key: 'hypothesis', title: 'Dynamic hypothesis', question: 'Do the stocks, flows and feedback explain that behaviour?' },
  { key: 'behaviour', title: 'Behaviour', question: 'Which loops drove the run?' },
  { key: 'testing', title: 'Testing', question: 'Does it run, are the units and step size sound, is anything behind the numbers?' },
];

const SECTION_OF_ID = [
  [/^boundary:no-notes$/, 'purpose'],
  [/^boundary:no-goals$/, 'purpose'],
  [/^boundary:/, 'boundary'],
  [/^reference:/, 'reference'],
  [/^structure:/, 'hypothesis'],
  [/^loops:/, 'behaviour'],
];

export function critiqueSectionOf(id) {
  for (const [re, key] of SECTION_OF_ID) if (re.test(id)) return key;
  return 'testing';
}

const SEVERITY_RANK = { problem: 0, attention: 1, note: 2 };
const MAX_FINDINGS = 24;
const MEANINGFUL_SHARE = 0.1;

function pct(x) { return `${Math.round(x * 100)}%`; }
const listNames = names => names.slice(0, 3).map(n => `'${n}'`).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '');

const allVariables = model => [
  ...(model.stocks || []), ...(model.flows || []),
  ...(model.auxiliaries || []), ...(model.constants || []),
];

function unitFinding(model) {
  const all = allVariables(model);
  const missing = all.filter(v => !String(v.units ?? '').trim());
  if (missing.length === 0) return null;
  return {
    id: 'units:undeclared', area: 'critique', severity: 'attention',
    message: `${missing.length} of ${all.length} variables declare no units (${listNames(missing.map(v => v.name || v.id))}), so the units checks have nothing to compare for them.`,
    variables: missing.map(v => v.id),
  };
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * What was checked and came back clear, as plain facts, per section. Only
 * what the app actually verified is stated: a section the app could not check
 * gets no line, and the screen says nothing about it. (What the app cannot
 * judge stays in `notChecked`, for the AI write-up's prompt only.)
 */
function checkedFacts(m, review, all, { assessment, result }) {
  const ids = new Set(review.findings.map(f => f.id));
  const out = [];
  const add = (section, text) => out.push({ section, text });

  const notesLength = String(m.notes || '').trim().length;
  const goals = (m.goals || []).length;
  const hasDescription = String(m.description || '').trim().length > 0;
  const recorded = [];
  if (hasDescription) recorded.push('a description');
  if (notesLength > 0) recorded.push(`${notesLength.toLocaleString('en-GB')} characters of notes`);
  if (goals > 0) recorded.push(plural(goals, 'goal'));
  if (recorded.length > 0) {
    const text = recorded.length === 1 ? recorded[0] : `${recorded.slice(0, -1).join(', ')} and ${recorded.at(-1)}`;
    add('purpose', `The model has ${text}.`);
  }

  if (!ids.has('boundary:set-path-inputs') && (m.stocks || []).length > 0) {
    add('boundary', 'No input other than a clock follows a set path into a stock.');
  }

  const refs = (m.referenceModels || []).length;
  if (refs > 0 && !ids.has('reference:not-linked') && !ids.has('reference:no-shape')) {
    add('reference', `${plural(refs, 'reference mode')} recorded, each linked to a variable and with a shape or data.`);
  }

  const structureClear = !['structure:stocks-without-flows', 'structure:flows-without-stocks', 'structure:no-feedback', 'structure:simple-feedback-only']
    .some(id => ids.has(id));
  if (structureClear && review.facts.loops > 0) {
    add('hypothesis', `${plural(review.facts.loops, 'feedback loop group')} found; every stock has a flow in or out and no flow is detached.`);
  }

  const parts = [];
  if (result) parts.push('the model runs');
  const assessorClean = assessment && !(assessment.findings || []).some(f => f.severity !== 'advisory');
  if (assessorClean) parts.push('the four checks raise nothing');
  if (all.length > 0 && !all.some(v => !String(v.units ?? '').trim())) parts.push(`all ${all.length} variables declare units`);
  if (parts.length > 0) {
    const text = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
    add('testing', text.charAt(0).toUpperCase() + text.slice(1) + '.');
  }
  return out;
}

function loopName(l) { return (l.nodeNames && l.nodeNames.length ? l.nodeNames.join(' → ') : l.label) || l.id; }
const typeWord = l => (l.type === 'R' ? 'reinforcing' : 'balancing');

function loopFindings(dominance, notChecked) {
  if (dominance === undefined || dominance === null) {
    notChecked.push('Which loop was in charge: no loop analysis was supplied (it needs a run).');
    return [];
  }
  const ranking = loopRanking(dominance);
  if (ranking.unsupported || ranking.tooComplex) {
    notChecked.push('Which loop was in charge: the loop analysis does not cover this model, so no loop is ranked.');
    return [];
  }
  const out = [];
  const inCharge = ranking.loops.filter(l => l.dominantFraction > 0);
  // A loop that held control for under a tenth of the run is a blip, not a handover.
  const meaningful = inCharge.filter(l => l.dominantFraction >= MEANINGFUL_SHARE);
  if (inCharge.length === 0) {
    if (ranking.totalLoops === 0) {
      notChecked.push('Loop behaviour: the model has no feedback loop to rank.');
    } else {
      notChecked.push('Which loop was in charge: no loop could be ranked in this run.');
    }
    return out;
  }
  const top = inCharge[0];
  out.push({
    id: 'loops:in-charge', area: 'critique', severity: 'note',
    message: `The ${typeWord(top)} loop through ${loopName(top)} was in charge for ${pct(top.dominantFraction)} of the run.`,
    variables: top.nodeIds || [],
  });
  // Two loops trading places is the ordinary story (growth then limit); only
  // three or more is worth saying.
  if (meaningful.length >= 3) {
    out.push({
      id: 'loops:handover', area: 'critique', severity: 'note',
      message: `Control passes between ${meaningful.length} loops during the run, so no single loop explains the whole of it; look at when each one takes over.`,
      variables: [],
    });
  }
  const uncertain = ranking.loops.filter(l => l.matters && l.polarityUncertain);
  if (uncertain.length > 0) {
    out.push({
      id: 'loops:polarity-uncertain', area: 'critique', severity: 'attention',
      message: `${uncertain.length} loop${uncertain.length === 1 ? '' : 's'} that matter${uncertain.length === 1 ? 's' : ''} rest${uncertain.length === 1 ? 's' : ''} on a link whose sign is not confirmed, so ${uncertain.length === 1 ? 'its' : 'their'} reinforcing or balancing label may be wrong.`,
      variables: [],
    });
  }
  if (ranking.enumerationTruncated || ranking.loopsNotShown > 0) {
    notChecked.push('Every loop: the search was capped, so some loops were not listed.');
  }
  return out;
}

/**
 * Loop dominance for a critique, or null when it cannot be computed. Never
 * throws: the critique says what it could not check.
 */
export function critiqueDominance(model, result) {
  if (!result?.timeSeries) return null;
  try { return groupByDesignLoop(computeLoopDominance(model, result)); } catch { return null; }
}

/**
 * critiqueFacts(model, { assessment?, result?, dominance? }) →
 *   { findings, sections, checked, notChecked, facts }
 *
 * `findings` carry `section`; `sections` list their ids in the method's order,
 * with empty sections kept so a reader sees what had nothing to say.
 */
export function critiqueFacts(model, { assessment = null, result = null, dominance = null } = {}) {
  const m = model || {};
  const review = designReviewFacts(m, { assessment, result, limit: 100 });
  const notChecked = [...review.notChecked];
  const all = [...review.findings];

  if (review.findings.length === 1 && review.findings[0].id === 'structure:empty') {
    return {
      findings: review.findings.map(f => ({ ...f, section: 'hypothesis' })),
      sections: CRITIQUE_SECTIONS.map(s => ({ ...s, ids: s.key === 'hypothesis' ? ['structure:empty'] : [] })),
      checked: [],
      notChecked,
      facts: { ...review.facts, omitted: 0 },
    };
  }

  const units = unitFinding(m);
  if (units) all.push(units);
  notChecked.push('Whether the declared units mean what the equations do: only the assessor\'s units checks are included.');
  all.push(...loopFindings(dominance, notChecked));
  if (!all.some(f => f.id.startsWith('substantiated:flip'))) {
    notChecked.push('Whether the conclusions hold when an input with nothing behind it is changed: that finding appears only when the conclusion-flip check was run.');
  }
  if (!result) notChecked.push('Anything about behaviour over time: the model was not run.');

  const rank = f => SEVERITY_RANK[f.severity] ?? 3;
  const sectionIndex = f => CRITIQUE_SECTIONS.findIndex(s => s.key === critiqueSectionOf(f.id));
  const ranked = all
    .map((f, i) => ({ f, i }))
    .sort((a, b) => (rank(a.f) - rank(b.f)) || (sectionIndex(a.f) - sectionIndex(b.f)) || (a.i - b.i))
    .map(x => x.f);
  const kept = ranked.slice(0, MAX_FINDINGS).map(f => ({ ...f, section: critiqueSectionOf(f.id) }));

  return {
    findings: kept,
    checked: checkedFacts(m, review, allVariables(m), { assessment, result }),
    sections: CRITIQUE_SECTIONS.map(s => ({ ...s, ids: kept.filter(f => f.section === s.key).map(f => f.id) })),
    notChecked: [...new Set(notChecked)],
    facts: { ...review.facts, omitted: Math.max(0, ranked.length - MAX_FINDINGS) },
  };
}
