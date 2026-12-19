// The assessor: three trust verdicts over a model, plus the fourth dimension
// (Readable) the Design panel already owns.
//
//   Sound          does it run, are units coherent, are there structural dead ends?
//   Robust         did the behaviour survive numerical scrutiny?
//   Substantiated  is anything behind the numbers, and does the conclusion move
//                  when they do?
//   Readable       can a reader follow the formulas? (formulaShape.js owns it)
//
// No score, no weighting, and no arithmetic across dimensions: each verdict is
// its own question and the worst thing it found. Every verdict can say "not
// checked yet", which is deliberately not the same as "fine" — the app has
// fought for that distinction in model tests and goals, and the assessor is the
// surface where claiming a pass without evidence would do most damage.
//
// Pure: no React, no DOM. The caller supplies the run (and, for the DT check,
// the same model at half the step), because running is the worker's job.

import { validateModel } from './validator.js';
import { warningCounts, warningDimension, summariseWarnings } from './warningDimensions.js';
import { readabilityFindings, SHAPE_BUDGET } from './formulaShape.js';
import { nonFiniteSeries, clampWarnings, clampKinds, oscillationArtifacts, dtConvergence } from './behaviourChecks.js';
import { overallFit } from './fitSummary.js';
import { conclusionFlipFindings } from './conclusionFlip.js';

const MAX_FINDINGS = 20;

export const VERDICT_STATES = ['good', 'attention', 'problem', 'unknown'];

export function stateWords(state) {
  switch (state) {
    case 'good': return 'holds up';
    case 'attention': return 'worth a look';
    case 'problem': return 'problem';
    default: return 'not checked';
  }
}

function verdict(state, headline, findings = [], detail = {}) {
  return { state, headline, findings: findings.slice(0, MAX_FINDINGS), detail };
}

function hasVariables(model) {
  return ['stocks', 'flows', 'auxiliaries', 'constants', 'tableFunctions']
    .some(k => (model?.[k] || []).length > 0);
}

// What could be backed, and how much of it is. Element-level and aggregate
// links both back their variable, so the key is type + id only.
function backingCoverage(model) {
  const targets = [
    ...(model?.stocks || []).map(v => `stock:${v.id}`),
    ...(model?.flows || []).map(v => `flow:${v.id}`),
    ...(model?.auxiliaries || []).map(v => `variable:${v.id}`),
    // Constants are the numbers a model rests on; leaving them out let a model
    // with every constant unbacked read as fully backed.
    ...(model?.constants || []).map(v => `variable:${v.id}`),
    ...(model?.causalLinks || []).map(l => `causal_link:${l.id}`),
  ];
  const backed = new Set((model?.backingLinks || []).map(b => `${b.targetType}:${b.targetId}`));
  const count = targets.filter(t => backed.has(t)).length;
  return { total: targets.length, backed: count, ratio: targets.length === 0 ? 1 : count / targets.length };
}

function soundVerdict(model, validation) {
  const errors = validation?.errors || [];
  if (errors.length > 0) {
    const findings = errors.map((message, i) => ({
      id: `sound:error:${i}`,
      dimension: 'sound',
      severity: 'problem',
      scope: {},
      message,
      variables: [],
      detail: {},
    }));
    return verdict('problem', `Cannot run: ${errors.length} validation error${errors.length === 1 ? '' : 's'}.`, findings);
  }

  const counts = warningCounts(validation);
  // Units, structure and simulation settings are facts about whether the model
  // is built correctly. Drift, evidence and readability are different questions
  // and belong to other dimensions.
  const relevant = counts.units + counts.structure + counts.simulation;
  const detail = { units: counts.units, structure: counts.structure, simulation: counts.simulation };
  if (relevant === 0) return verdict('good', 'Runs, with coherent units and no structural dead ends.', [], detail);

  const parts = [
    counts.units > 0 ? `${counts.units} unit${counts.units === 1 ? '' : 's'}` : null,
    counts.structure > 0 ? `${counts.structure} structural` : null,
    counts.simulation > 0 ? `${counts.simulation} simulation setting${counts.simulation === 1 ? '' : 's'}` : null,
  ].filter(Boolean).join(', ');
  // The warnings themselves, grouped as the Model panel's Health groups them, so
  // the row opens to what the headline counts. Advisory: they are listed and
  // counted here, and are not design-review or critique findings.
  const findings = [];
  for (const group of summariseWarnings(validation).groups) {
    if (!['units', 'structure', 'simulation'].includes(group.key)) continue;
    group.items.forEach((message, i) => findings.push({
      id: `sound:warning:${group.key}:${i}`,
      dimension: 'sound',
      severity: 'advisory',
      scope: {},
      message,
      variables: [],
      detail: { group: group.label },
    }));
  }
  return verdict('attention', `Runs, but ${parts} warning${relevant === 1 ? '' : 's'} to look at.`, findings, detail);
}

// A verdict's headline is a SUMMARY, never the first finding repeated under it.
// The panel renders both, and a reader adding up the lines must get the same
// answer as the count at the bottom of the page.
function summarise(findings, labelOf) {
  const labels = [...new Set(findings.map(labelOf).filter(Boolean))];
  const count = findings.length;
  return labels.length === 0
    ? `${count} finding${count === 1 ? '' : 's'} to look at.`
    : `${count} thing${count === 1 ? '' : 's'} to look at: ${labels.join('; ')}.`;
}

function robustArea(id) {
  if (id.startsWith('robust:clamp')) return 'a value held at zero';
  if (id.startsWith('robust:oscillation')) return 'an oscillation that changes with the step size';
  if (id.startsWith('robust:dt-convergence')) return 'a result that moves with the step size';
  if (id.startsWith('robust:non-finite')) return 'non-finite values';
  return null;
}

function substantiatedArea(finding) {
  if (finding.id === 'substantiated:coverage') {
    return finding.detail?.backed === 0 ? 'nothing is backed' : 'thin coverage';
  }
  if (finding.id === 'substantiated:evidence-warnings') {
    return `${finding.detail?.warningCount ?? 0} evidence warnings`;
  }
  if (finding.id === 'substantiated:fit') return 'the fit against the data';
  if (finding.id.startsWith('substantiated:flip')) return 'a conclusion that moves with an unbacked number';
  return null;
}

// The Readable headline names what the notes are, as the other verdicts do,
// instead of a bare count: which formulas nest too deep, which variables only
// restate another.
function readableHeadline(readability) {
  const named = prefix => readability.findings
    .filter(f => f.id.startsWith(prefix))
    .map(f => f.scope?.variableName || f.variables?.[0])
    .filter(Boolean);
  const deep = named('readable:shape:');
  const thin = named('readable:thin:');
  const parts = [];
  if (deep.length > 0) {
    parts.push(`${deep.length} formula${deep.length === 1 ? ' nests' : 's nest'} more than ${SHAPE_BUDGET} blocks deep (${listNames(deep)})`);
  }
  if (thin.length > 0) {
    parts.push(`${thin.length} variable${thin.length === 1 ? ' only restates' : 's only restate'} another (${listNames(thin)})`);
  }
  if (parts.length === 0) {
    const n = readability.findings.length;
    parts.push(`${n} readability note${n === 1 ? '' : 's'}`);
  }
  const coverage = readability.coverage.described < readability.coverage.total
    ? ` - ${readability.coverage.described} of ${readability.coverage.total} variables have a description`
    : '';
  return `${parts.join('; ')}${coverage}.`;
}

function listNames(names) {
  const quoted = names.map(n => `'${n}'`);
  if (quoted.length > 3) return `${quoted.slice(0, 3).join(', ')} and ${quoted.length - 3} more`;
  return quoted.length <= 1 ? (quoted[0] || '') : `${quoted.slice(0, -1).join(', ')} and ${quoted[quoted.length - 1]}`;
}

// One sentence per kind of clamp, so the finding names what was actually held:
// a one-way flow cut to zero is a different fault from a stock that ran dry.
function clampMessage(kinds) {
  const parts = [];
  if (kinds.flow.length > 0) {
    parts.push(`${kinds.flow.length === 1 ? 'One-way flow' : 'One-way flows'} ${listNames(kinds.flow)} computed a negative rate and ${kinds.flow.length === 1 ? 'was' : 'were'} held at zero — if reverse flow is intended, make ${kinds.flow.length === 1 ? 'it' : 'them'} two-way; if not, the formula is asking for more than it should.`);
  }
  if (kinds.outflow.length > 0) {
    parts.push(`${kinds.outflow.length === 1 ? 'Stock' : 'Stocks'} ${listNames(kinds.outflow)} ran short, so ${kinds.outflow.length === 1 ? 'its' : 'their'} outflows were cut to what ${kinds.outflow.length === 1 ? 'it' : 'they'} held — the model may be draining more than it has.`);
  }
  if (kinds.stock.length > 0) {
    parts.push(`${kinds.stock.length === 1 ? 'Stock' : 'Stocks'} ${listNames(kinds.stock)} went below zero and ${kinds.stock.length === 1 ? 'was' : 'were'} held at zero — a clamped plateau is not an equilibrium.`);
  }
  if (parts.length === 0) {
    parts.push(`The run reported ${kinds.other.length === 1 ? 'a clamp' : `${kinds.other.length} clamps`}: ${kinds.other[0]}`);
  }
  return parts.join(' ');
}

// Why a half-step run that was supplied could not be compared, in words.
const CONVERGENCE_SKIPPED = {
  'axes-differ': 'its saved times do not line up with this run',
  'nothing-comparable': 'the two runs have no series in common',
  'no-run': 'one of the runs has no results',
};

function robustVerdict(model, result, halvedResult) {
  if (!result?.timeSeries) {
    return verdict('unknown', 'Run the model to check its behaviour.', [], {});
  }
  const findings = [];

  const nonFinite = nonFiniteSeries(model, result);
  for (const entry of nonFinite) {
    findings.push({
      id: `robust:non-finite:${entry.variableId}${entry.element ? `:${entry.element}` : ''}`,
      dimension: 'robust',
      severity: 'problem',
      scope: { variableId: entry.variableId },
      message: `${entry.name}${entry.element ? `[${entry.element}]` : ''} has ${entry.count} non-finite value${entry.count === 1 ? '' : 's'} — the run produced ${entry.count === 1 ? 'a value' : 'values'} that are not a number.`,
      variables: [entry.variableId],
      detail: entry,
    });
  }
  if (findings.length > 0) {
    return verdict('problem', `${findings.length} series produced NaN or Infinity.`, findings);
  }

  const clamped = clampWarnings(result);
  if (clamped.length > 0) {
    findings.push({
      id: 'robust:clamp',
      dimension: 'robust',
      severity: 'attention',
      scope: {},
      message: clampMessage(clampKinds(result)),
      variables: [],
      detail: { warnings: clamped },
    });
  }

  // Ringing is a measurement, not a heuristic: it is only claimed when the
  // oscillation actually changes between the run and the same model at half
  // the step. Without the second run there is nothing to compare, so nothing
  // is said (Run → Assess's "Check the step size" produces it).
  const ringing = halvedResult ? oscillationArtifacts(model, result, halvedResult) : [];
  const timeUnit = model?.experimentDefaults?.timeUnit;
  const periodWords = value => `${Number(value.toPrecision(2))}${timeUnit ? ` ${timeUnit}` : ''}`;
  const amountWords = value => String(Number(value.toPrecision(3)));
  for (const entry of ringing.slice(0, 3)) {
    const label = `${entry.name}${entry.element ? `[${entry.element}]` : ''}`;
    let message;
    if (entry.reason === 'disappears') {
      message = `${label} oscillates with a period of ${periodWords(entry.base.periodTime)} in this run and does not oscillate at half the step — the oscillation is an artefact of the step size, not the system.`;
    } else if (entry.reason === 'amplitude') {
      message = `${label} oscillates at the same period, but its swing changes from ${amountWords(entry.base.amplitude)} to ${amountWords(entry.halved.amplitude)} when the step is halved — an oscillation that changes with the step size is an artefact of the step size, not the system.`;
    } else {
      message = `${label} oscillates with a period of ${periodWords(entry.base.periodTime)} in this run and ${periodWords(entry.halved.periodTime)} at half the step — an oscillation that changes with the step size is an artefact of the step size, not the system.`;
    }
    if (entry.switchDriven) {
      message += ' A switch (IF_THEN_ELSE) behind it flips at the step size; add a deadband or smooth the switch.';
    }
    findings.push({
      id: `robust:oscillation:${entry.variableId}${entry.element ? `:${entry.element}` : ''}`,
      dimension: 'robust',
      severity: 'attention',
      scope: { variableId: entry.variableId },
      message,
      variables: [entry.variableId],
      detail: entry,
    });
  }

  let convergence = { compared: false, reason: 'not-run' };
  if (halvedResult) {
    const stockIds = (model?.stocks || []).map(st => st.id);
    convergence = dtConvergence(result, halvedResult, { ids: stockIds.length ? stockIds : null });
    if (convergence.compared && convergence.over.length > 0) {
      const worst = convergence.over[0];
      findings.push({
        id: 'robust:dt-convergence',
        dimension: 'robust',
        severity: 'attention',
        scope: { variableId: worst.variableId },
        message: `Halving DT moves ${convergence.over.length === 1 ? 'one series' : `${convergence.over.length} series`} by more than ${Math.round(convergence.tolerance * 100)}% (worst: ${(worst.relative * 100).toFixed(1)}%) — the run is sensitive to the step size.`,
        variables: convergence.over.map(d => d.variableId),
        detail: convergence,
      });
    }
  }

  const skipped = halvedResult && !convergence.compared
    ? ` The half-step run could not be compared: ${CONVERGENCE_SKIPPED[convergence.reason] || convergence.reason}.`
    : '';
  if (findings.length === 0) {
    return verdict('good', convergence.compared
      ? 'No non-finite values, nothing held at zero, and halving DT changes nothing material.'
      : `No non-finite values and nothing held at zero.${skipped}`, [], { convergence });
  }
  if (skipped) {
    return verdict('attention', `${summarise(findings, f => robustArea(f.id))}${skipped}`, findings, { convergence });
  }
  return verdict('attention', summarise(findings, f => robustArea(f.id)), findings, { convergence });
}

function substantiatedVerdict(model, result, comparison, validation, flipVariants) {
  if (!hasVariables(model)) return verdict('unknown', 'Nothing to assess yet.', [], {});
  const coverage = backingCoverage(model);
  const counts = warningCounts(validation);
  const findings = [];
  let flip = { checked: 0, outputs: [], findings: [] };

  if (coverage.backed === 0) {
    findings.push({
      id: 'substantiated:coverage',
      dimension: 'substantiated',
      severity: 'attention',
      scope: {},
      message: `Nothing in the model is backed — none of its ${coverage.total} stocks, flows, calculations or links has evidence or an assumption behind it.`,
      variables: [],
      detail: coverage,
    });
  } else if (coverage.ratio < 0.2) {
    findings.push({
      id: 'substantiated:coverage',
      dimension: 'substantiated',
      severity: 'attention',
      scope: {},
      message: `Only ${coverage.backed} of ${coverage.total} elements are backed by evidence or an assumption.`,
      variables: [],
      detail: coverage,
    });
  }

  if (counts.evidence > 0) {
    findings.push({
      id: 'substantiated:evidence-warnings',
      dimension: 'substantiated',
      severity: 'attention',
      scope: {},
      message: (() => {
        const first = (validation?.warnings || []).find(w => warningDimension(w) === 'evidence');
        const example = first ? (first.length > 110 ? `${first.slice(0, 109)}…` : first) : null;
        return `${counts.evidence} evidence warning${counts.evidence === 1 ? '' : 's'}${example ? `, e.g. "${example}"` : ''}.`;
      })(),
      variables: [],
      detail: { warningCount: counts.evidence },
    });
  }

  // Goals are targets, not evidence: whether a run meets them is shown with the
  // results (GoalsPanel), not here.

  if (comparison && Array.isArray(comparison.comparisons) && comparison.comparisons.length > 0) {
    const fit = overallFit(comparison.comparisons);
    if (fit && fit.verdict && fit.verdict !== 'close') {
      findings.push({
        id: 'substantiated:fit',
        dimension: 'substantiated',
        severity: 'attention',
        scope: {},
        message: fit.sentence,
        variables: [],
        detail: { gap: fit.gap, verdict: fit.verdict },
      });
    }
  }

  // The conclusion test: does the answer move when an unbacked constant does?
  // The caller has already run the variants (running is not the engine's job).
  if (result && Array.isArray(flipVariants) && flipVariants.length > 0) {
    flip = conclusionFlipFindings(model, result, flipVariants);
    findings.push(...flip.findings);
  }

  if (findings.length === 0) {
    // Say only what was checked: coverage is counted, and the fit is checked only
    // when data was compared. Neither is a claim about the run's goals.
    const fitChecked = !!(comparison && Array.isArray(comparison.comparisons) && comparison.comparisons.length > 0);
    const headline = `${coverage.backed} of ${coverage.total} elements are backed. ${fitChecked ? 'The run is close to the data.' : 'No data is attached, so the fit is not checked.'}`;
    return verdict('good', headline, [], { coverage, flip, fitChecked });
  }
  return verdict('attention', summarise(findings, substantiatedArea), findings, { coverage, flip });
}
/**
 * assessModel(model, options) → { verdicts, findings, facts }
 *
 * options:
 *   validation   an existing validateModel result (avoids recomputing it)
 *   result       a completed run, for Robust and for goal outcomes
 *   halvedResult the same model at DT/2, for the convergence check
 *   comparison   { comparisons, summary } from compareEmpiricalData
 */
export function assessModel(model, { validation, result, halvedResult, comparison, flipVariants } = {}) {
  if (!model) return { verdicts: {}, findings: [], facts: {} };
  const checked = validation || validateModel(model);

  if (!hasVariables(model)) {
    const nothing = verdict('unknown', 'Nothing to assess yet — add a stock, flow or calculation first.', [], {});
    return {
      verdicts: { sound: nothing, robust: nothing, substantiated: nothing, readable: nothing },
      findings: [],
      facts: { errors: 0, warnings: 0, hasRun: false },
    };
  }

  const readability = readabilityFindings(model);
  const readable = verdict(
    readability.findings.length === 0 ? 'good' : 'attention',
    readability.findings.length === 0
      ? 'Every formula reads in blocks, and every variable says what it is.'
      : readableHeadline(readability),
    readability.findings,
    { coverage: readability.coverage },
  );

  const verdicts = {
    sound: soundVerdict(model, checked),
    robust: robustVerdict(model, result, halvedResult),
    substantiated: substantiatedVerdict(model, result, comparison, checked, flipVariants),
    readable,
  };

  return {
    verdicts,
    findings: Object.values(verdicts).flatMap(v => v.findings),
    facts: {
      errors: (checked.errors || []).length,
      warnings: (checked.warnings || []).length,
      hasRun: !!result?.timeSeries,
      readabilityCoverage: readability.coverage,
    },
  };
}
