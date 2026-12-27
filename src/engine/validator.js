// validateModel(modelJson) → { errors: string[], warnings: string[] }
// Never throws. Errors block execution. Warnings shown but do not block.

import { buildDataSeries, staleDataSeries, MAX_DATA_POINTS_WARNING } from './dataSeries.js';
import { parseEquation, getReferencedVariables, getComputeDependencies, getDelayCalls, delayStageCount, AGGREGATION_FNS } from './equations.js';
import { inferPolarity, modelPolarityContext } from './polarityInference.js';
import { initialEvaluableAuxNames } from './initialEvaluation.js';
// The cache module imports this one too; the cycle is safe because
// neither touches the other's exports until a function is called.
import { cachedTopologicalSort } from './modelCache.js';
import { subModelInterfaceIssues } from './subModelInterface.js';
import { parseUnitString, formatUnit, inferUnits, unitsEqual, canonicalTimeSymbol, compareUnits, formatUnitFactor, unitFactorMagnitude, UNKNOWN } from './units.js';
import { detectLoops } from './loops.js';

// Loops searched for in validation when nothing refers to a specific loop
// (see W12 below). Plenty to tell "in 2 or more loops" from "in fewer".
const VALIDATION_LOOP_CAP = 500;
import { labelFor } from '../shared/nodeLabels.js';
import { isCalendarModeEnabled } from './calendarTime.js';
import { getSubscripts, hasSubscripts, subscriptsEqual, subscriptsEqualOrdered, elementsOfSubscripts } from './subscriptUtils.js';
import { flattenSubscriptedModel } from './subscriptFlatten.js';
import { outputsOf } from './outputGroups.js';
import { shapeFindings, thinVariableFindings, findingWarning } from './formulaShape.js';
import { summarisePolarityUncertainty, polarityUncertaintyWarning } from './polarityUncertainty.js';
import { tooManyStepsMessage } from './runLimits.js';

// W2 reads time constants that are named constants, not only literal numbers:
// the build rules forbid numbers inside equations, so a model that follows
// them writes DELAY3(x, delivery_time) and stock / adjustment_time. A constant
// counts as a time constant when it is the delay argument of a delay function,
// or when it is a divisor whose units are exactly the model's time unit.
const NAMED_DELAY_FNS = new Set(['DELAY1', 'DELAY3', 'SMOOTH', 'DELAY_FIXED', 'SMOOTH3', 'DELAY_N', 'SMOOTH_N']);
function namedTimeConstants(ast, constants, timeSym) {
  const byName = new Map();
  for (const c of constants || []) {
    const v = Number(c?.value);
    if (c?.name && typeof c.value !== 'object' && Number.isFinite(v)) byName.set(c.name, c);
  }
  const found = [];
  const isTimeUnits = c => {
    if (!timeSym) return false;
    const u = parseUnitString(c.units);
    return u !== UNKNOWN && unitsEqual(u, { [timeSym]: 1 }) && Object.keys(u).length === 1;
  };
  (function walk(node) {
    if (!node) return;
    if (node.type === 'Call' && NAMED_DELAY_FNS.has(node.name) && node.args[1]?.type === 'Var' && byName.has(node.args[1].name)) {
      found.push({ time: Number(byName.get(node.args[1].name).value), stages: delayStageCount(node) });
    }
    if (node.type === 'BinOp' && node.op === '/' && node.right?.type === 'Var' && byName.has(node.right.name) && isTimeUnits(byName.get(node.right.name))) {
      found.push({ time: Number(byName.get(node.right.name).value), stages: 1 });
    }
    if (node.left) walk(node.left);
    if (node.right) walk(node.right);
    if (node.operand) walk(node.operand);
    if (node.args) node.args.forEach(walk);
  })(ast);
  return found;
}

// A bare number multiplying or dividing something stands for an implicit
// unit (0.1 * Stock is a rate of 0.1 per time unit), so the declared units
// can't be judged against it. The units check stays silent on those
// equations rather than guess.
function hasScalingLiteral(ast) {
  if (!ast) return false;
  if (ast.type === 'Num') return true;
  if (ast.type === 'Unary') return hasScalingLiteral(ast.operand);
  if (ast.type === 'BinOp') {
    if ((ast.op === '*' || ast.op === '/') && (ast.left?.type === 'Num' || ast.right?.type === 'Num')) return true;
    return hasScalingLiteral(ast.left) || hasScalingLiteral(ast.right);
  }
  if (ast.args) return ast.args.some(a => a?.type !== 'Num' && hasScalingLiteral(a));
  return false;
}

// `errorsOnly`: stop after the blocking errors and skip the warnings pass
// (which includes loop detection). Deciding whether a model can RUN needs
// only the errors, and a run does that on every variant — see
// modelCache.js. Every error check comes before the first warning, so the
// errors are identical either way.
export function validateModel(modelJson, { errorsOnly = false } = {}) {
  const errors = [];
  const warnings = [];
  let polarityUncertainty = null; // set by the loop checks below

  if (!modelJson || typeof modelJson !== 'object') {
    return { errors: ['Model is not a valid object'], warnings: [] };
  }

  const {
    stocks = [],
    flows = [],
    auxiliaries = [],
    constants = [],
    tableFunctions = [],
    causalLinks = [],
    evidence = [],
    assumptions = [],
    referenceModes = [],
    backingLinks = [],
    backingLinkSettings = {},
    experimentDefaults = {},
    subscriptRanges = [],
  } = modelJson;

  const rangeById = Object.fromEntries(subscriptRanges.map(r => [r.id, r]));
  const rangeByName = Object.fromEntries(subscriptRanges.map(r => [r.name, r]));
  const varsByName = {};
  for (const v of [...stocks, ...flows, ...auxiliaries, ...constants]) {
    varsByName[v.name] = { subscripts: getSubscripts(v) };
  }

  function kindOf(v) {
    return stocks.includes(v) ? 'stock' : flows.includes(v) ? 'flow' : auxiliaries.includes(v) ? 'auxiliary' : 'constant';
  }

  // Build complete variable name sets
  const stockIds   = new Set(stocks.map(s => s.id));
  const stockNames = new Set(stocks.map(s => s.name));
  const allNames   = new Set([
    ...stocks.map(s => s.name),
    ...flows.map(f => f.name),
    ...auxiliaries.map(a => a.name),
    ...constants.map(c => c.name),
    ...tableFunctions.map(t => t.name),
    'TIME', 'DATE',
  ]);

  // ── E1: Missing equation ─────────────────────────────────────────────────────
  for (const s of stocks) {
    if (!s.initialEquation || s.initialEquation.trim() === '') {
      errors.push(`${labelFor('stock')} '${s.name}': missing initial equation.`);
    }
  }
  for (const f of flows) {
    if (!f.equation || f.equation.trim() === '') {
      errors.push(`${labelFor('flow')} '${f.name}': missing equation.`);
    }
  }
  for (const a of auxiliaries) {
    if (!a.equation || a.equation.trim() === '') {
      errors.push(`${labelFor('auxiliary')} '${a.name}': missing equation.`);
    }
  }

  // ── E2 & E3: Parse equations and check undefined references ──────────────────
  const parsedAuxs = {};
  const parsedFlows = {};
  const parsedStockInitials = {};
  // 3G (FN-06): the auxiliaries stock initials may legally reference —
  // shared classification with the integrator's initial-time pass.
  const initialAuxNames = initialEvaluableAuxNames(modelJson);

  for (const s of stocks) {
    if (!s.initialEquation) continue;
    const result = parseEquation(s.initialEquation, allNames);
    if (!result.ok) {
      errors.push(`${labelFor('stock')} '${s.name}': equation parse error — ${result.error}`);
    } else {
      parsedStockInitials[s.id] = result.ast;
      // E5: initial values are computed before the first step, so a
      // reference must be resolvable at initial time. 3G (FN-06) widened
      // what that means: TIME, DATE, constants, table functions (via
      // LOOKUP), and — new — auxiliaries whose own transitive
      // dependencies are constants only (initialEvaluation.js, the SAME
      // classification the integrator's initial-time pass uses, so this
      // check and the runtime can't drift apart). Stocks, flows, and
      // stock/flow/delay-dependent auxiliaries remain errors — catching
      // them here turns a runtime "not found in scope" crash into a
      // validation message, per the errors-block-runtime-errors contract.
      const refs = getReferencedVariables(result.ast);
      for (const ref of refs) {
        if (ref === 'TIME' || ref === 'DATE') continue;
        const referencedStock = stocks.find(st => st.name === ref && st.id !== s.id);
        if (referencedStock) {
          errors.push(`${labelFor('stock')} '${s.name}': initial value must not reference another ${labelFor('stock').toLowerCase()} ('${ref}').`);
          continue;
        }
        const referencedFlow = flows.find(f => f.name === ref);
        if (referencedFlow) {
          errors.push(`${labelFor('stock')} '${s.name}': initial value must not reference a ${labelFor('flow').toLowerCase()} ('${ref}') — flows have no value before the first step.`);
          continue;
        }
        const referencedAux = auxiliaries.find(a => a.name === ref);
        if (referencedAux && !initialAuxNames.has(ref)) {
          if (hasSubscripts(referencedAux)) {
            errors.push(`${labelFor('stock')} '${s.name}': initial value can't use subscripted ${labelFor('auxiliary').toLowerCase()} '${ref}' — it must depend only on constants, TIME/DATE, LOOKUP, or other initial helpers.`);
          } else {
            errors.push(`${labelFor('stock')} '${s.name}': initial value can't use ${labelFor('auxiliary').toLowerCase()} '${ref}' — it depends (directly or indirectly) on a ${labelFor('stock').toLowerCase()}, ${labelFor('flow').toLowerCase()}, delay, or random draw, none of which exist before the first step. Auxiliaries computed purely from constants are fine.`);
          }
        }
      }
    }
  }

  for (const f of flows) {
    if (!f.equation) continue;
    const result = parseEquation(f.equation, allNames);
    if (!result.ok) {
      errors.push(`${labelFor('flow')} '${f.name}': equation parse error — ${result.error}`);
    } else {
      parsedFlows[f.id] = result.ast;
    }
  }

  for (const a of auxiliaries) {
    if (!a.equation) continue;
    const result = parseEquation(a.equation, allNames);
    if (!result.ok) {
      errors.push(`${labelFor('auxiliary')} '${a.name}': equation parse error — ${result.error}`);
    } else {
      parsedAuxs[a.id] = result.ast;
    }
  }

  // ── E4: Circular dependency among auxiliaries, flows, or table functions ──────
  try {
    cachedTopologicalSort(auxiliaries, flows, constants, stocks, tableFunctions);
  } catch (e) {
    // A whole-variable cycle may be a false one: East can depend on West
    // while West's own equation is fixed. If the element model is acyclic,
    // the run is valid and buildModel's run() evaluates it per element.
    let elementAcyclic = false;
    if (e.cycles) {
      const flat = flattenSubscriptedModel(modelJson);
      if (!flat.unsupported) {
        try {
          cachedTopologicalSort(
            flat.model.auxiliaries || [], flat.model.flows || [], flat.model.constants || [],
            flat.model.stocks || [], flat.model.tableFunctions || [],
          );
          elementAcyclic = true;
        } catch { /* a real cycle at element level */ }
      }
    }
    if (!elementAcyclic) errors.push(e.message.replace('Circular dependency detected among', 'Circular dependency among'));
  }

  // ── E6: DT zero or negative ───────────────────────────────────────────────────
  if (experimentDefaults.dt !== undefined && experimentDefaults.dt !== null) {
    if (Number(experimentDefaults.dt) <= 0) {
      errors.push('Experiment: DT must be positive.');
    }
  }

  // A run with an absurd number of steps would exhaust the tab's memory.
  {
    const dtv = Number(experimentDefaults.dt ?? 0.25);
    if (dtv > 0) {
      const tooLong = tooManyStepsMessage(experimentDefaults.startTime ?? 0, experimentDefaults.stopTime ?? 100, dtv);
      if (tooLong) errors.push(`Experiment: ${tooLong}`);
    }
  }

  // 3D (FN-23/FN-01): startTime must precede stopTime, and the save
  // interval must be a positive whole multiple of DT (the recording
  // cadence is an integer step-index modulo — see integrator.js).
  {
    const st = experimentDefaults.startTime;
    if (st !== undefined && st !== null && st !== 0) {
      if (!Number.isFinite(Number(st))) {
        errors.push('Experiment: start time must be a finite number.');
      } else if (Number(st) >= Number(experimentDefaults.stopTime ?? 100)) {
        errors.push(`Experiment: start time (${st}) must be less than stop time (${experimentDefaults.stopTime ?? 100}).`);
      }
    }
    const sp = experimentDefaults.savePer;
    const dtv = Number(experimentDefaults.dt ?? 0.25);
    if (sp !== undefined && sp !== null && sp !== '' && dtv > 0) {
      if (!Number.isFinite(Number(sp)) || Number(sp) <= 0) {
        errors.push('Experiment: save interval (SAVEPER) must be a positive number.');
      } else {
        const ratio = Number(sp) / dtv;
        if (Math.abs(ratio - Math.round(ratio)) > 1e-9) {
          errors.push(`Experiment: save interval (${sp}) must be a whole multiple of DT (${dtv}).`);
        }
      }
    }
  }

  // ── E7-E11: Subscript/array checks ────────────────────────────────────────────
  // A subscripted variable's equation is evaluated once per element (or, for
  // 2+ dimensions, once per composite element — see subscriptUtils.js), using
  // the same equation text for every element (see ADR-004). Within that equation:
  //  - a bare (unbracketed) reference to another variable subscripted on
  //    EXACTLY the same dimensions, in the same declared order, is valid
  //    (elementwise) — the locked "strict, no auto-broadcast" semantics
  //  - Var[ElementA, ElementB, ...] is valid anywhere, for any variable, and
  //    must supply one index per dimension, each a real element of the
  //    corresponding range (positional, by the target's own declared order)
  //  - a bare reference to a variable subscripted on different dimensions (or
  //    a different order), or to a subscripted variable from a
  //    non-subscripted (scalar) equation, is not allowed — it must be
  //    indexed explicitly
  for (const v of [...stocks, ...flows, ...auxiliaries, ...constants]) {
    for (const rangeId of getSubscripts(v)) {
      if (!rangeById[rangeId]) {
        errors.push(`${labelFor(kindOf(v))} '${v.name}': references unknown subscript range '${rangeId}'.`);
      }
    }
  }

  for (const f of flows) {
    if (!hasSubscripts(f)) continue;
    const fSubs = getSubscripts(f);
    for (const stockId of [f.sourceStockId, f.destStockId]) {
      if (!stockId) continue;
      const s = stocks.find(x => x.id === stockId);
      if (s && !subscriptsEqual(getSubscripts(s), fSubs)) {
        const label = fSubs.map(id => rangeById[id]?.name ?? id).join(', ');
        errors.push(`${labelFor('flow')} '${f.name}' (subscripted by '${label}') connects to ${labelFor('stock').toLowerCase()} '${s.name}', which does not share the same subscript range.`);
      }
    }
  }

  function checkEquationSubscripts(ast, ownerName, ownerSubscripts) {
    function walk(node) {
      if (!node) return;
      // 3I (FN-08/ADR-033): inside an aggregation call, a BARE subscripted
      // reference is the point, not a mistake — SUM(population) totals
      // every element. Validate the argument's shape here and skip the
      // strict no-bare-reference rule for it; a scalar argument is an
      // error (there's nothing to aggregate).
      if (node.type === 'Call' && AGGREGATION_FNS.has(node.name)) {
        const arg = node.args[0];
        if (arg?.type === 'Var') {
          const targetSubs = varsByName[arg.name]?.subscripts || [];
          if (targetSubs.length === 0) {
            errors.push(`'${ownerName}': ${node.name}('${arg.name}') — '${arg.name}' isn't subscripted; ${node.name} aggregates a variable's elements.`);
          }
        } else if (arg?.type === 'IndexedVar' && arg.marked?.some(Boolean)) {
          const targetSubs = varsByName[arg.name]?.subscripts || [];
          if (targetSubs.length === 0) {
            errors.push(`'${ownerName}': ${node.name}('${arg.name}[…!]') — '${arg.name}' isn't subscripted.`);
          } else if (arg.indices.some((_, i) => !arg.marked[i])) {
            errors.push(`'${ownerName}': ${node.name}('${arg.name}[…]') — mark every dimension in a partial reduction, e.g. ${node.name}(${arg.name}[Region!]).`);
          } else {
            const markedIds = arg.indices.map(token => rangeById[token]?.id || rangeByName[token]?.id);
            const unknownToken = arg.indices.find((_, i) => !markedIds[i]);
            if (unknownToken) {
              errors.push(`'${ownerName}': ${node.name}('${arg.name}[…!]') — '${unknownToken}' is not a subscript range of this model.`);
            } else {
              const unknown = markedIds.find(id => !targetSubs.includes(id));
              if (unknown) {
                errors.push(`'${ownerName}': ${node.name}('${arg.name}[…!]') — '${arg.name}' is not subscripted by '${rangeById[unknown]?.name || unknown}'.`);
              } else {
                const live = targetSubs.filter(id => !markedIds.includes(id));
                if (!subscriptsEqualOrdered(live, ownerSubscripts)) {
                  const liveNames = live.map(id => rangeById[id]?.name || id).join(', ') || 'no dimensions';
                  errors.push(`'${ownerName}': ${node.name}('${arg.name}[…!]') leaves ${liveNames}; this equation must be on a variable subscripted by exactly ${liveNames}.`);
                }
              }
            }
          }
        } else if (arg?.type === 'IndexedVar') {
          errors.push(`'${ownerName}': ${node.name}('${arg.name}[…]') — mark the dimension being reduced, e.g. ${node.name}(${arg.name}[Region!]).`);
        } else {
          errors.push(`'${ownerName}': ${node.name} expects a subscripted variable's name (${node.name}(population)) or a marked dimension (${node.name}(price[Region!])) as its argument.`);
        }
        node.args.slice(1).forEach(walk);
        return;
      }
      if (node.type === 'IndexedVar') {
        if (node.marked?.some(Boolean)) {
          errors.push(`'${ownerName}': '${node.name}[${node.indices.join(', ')}!]' can only be used inside SUM, MEAN, VMAX or VMIN.`);
        } else {
          const target = varsByName[node.name];
          const targetSubscripts = target?.subscripts || [];
          const label = node.indices.join(', ');
          if (targetSubscripts.length > 0) {
            if (node.indices.length !== targetSubscripts.length) {
              errors.push(`'${ownerName}': '${node.name}[${label}]' expects ${targetSubscripts.length} subscript(s) but got ${node.indices.length}.`);
            } else {
              for (let i = 0; i < targetSubscripts.length; i++) {
                const range = rangeById[targetSubscripts[i]];
                if (range && !range.elements.includes(node.indices[i])) {
                  errors.push(`'${ownerName}': '${node.name}[${label}]' — '${node.indices[i]}' is not an element of subscript range '${range.name}'.`);
                }
              }
            }
          }
        }
      }
      if (node.type === 'Var') {
        const target = varsByName[node.name];
        const targetSubscripts = target?.subscripts || [];
        if (targetSubscripts.length > 0 && !subscriptsEqualOrdered(targetSubscripts, ownerSubscripts)) {
          const n = targetSubscripts.length;
          const placeholder = Array.from({ length: n }, (_, i) => `Element${n > 1 ? i + 1 : ''}`).join(', ');
          errors.push(`'${ownerName}': '${node.name}' is subscripted and must be referenced as '${node.name}[${placeholder}]', not used bare, in this equation.`);
        }
      }
      if (node.left) walk(node.left);
      if (node.right) walk(node.right);
      if (node.operand) walk(node.operand);
      if (node.args) node.args.forEach(walk);
    }
    walk(ast);
  }

  for (const s of stocks) if (parsedStockInitials[s.id]) checkEquationSubscripts(parsedStockInitials[s.id], s.name, getSubscripts(s));
  for (const f of flows) if (parsedFlows[f.id]) checkEquationSubscripts(parsedFlows[f.id], f.name, getSubscripts(f));
  for (const a of auxiliaries) if (parsedAuxs[a.id]) checkEquationSubscripts(parsedAuxs[a.id], a.name, getSubscripts(a));

  // Except-clauses (per-element equation overrides) — legal only on
  // subscripted stocks/flows/auxiliaries; each key must be a real composite
  // element of the variable's own dimensions, and each override equation is
  // held to the exact same parse/reference rules as the default equation
  // (checkEquationSubscripts above), using the SAME owner subscripts — a
  // bare same-context reference inside an override still resolves per the
  // strict rule, it's just pinned to one composite element instead of
  // iterating all of them.
  for (const v of [...stocks, ...flows, ...auxiliaries]) {
    const exceptions = v.exceptEquations;
    if (!exceptions || Object.keys(exceptions).length === 0) continue;
    const vSubs = getSubscripts(v);
    if (vSubs.length === 0) {
      errors.push(`${labelFor(kindOf(v))} '${v.name}': has per-element equation overrides but is not subscripted.`);
      continue;
    }
    const validKeys = new Set(elementsOfSubscripts(vSubs, rangeById));
    for (const [key, eqnText] of Object.entries(exceptions)) {
      if (!validKeys.has(key)) {
        errors.push(`${labelFor(kindOf(v))} '${v.name}': override for '${key}' does not match a real element of its subscript range(s).`);
        continue;
      }
      if (!eqnText || eqnText.trim() === '') {
        errors.push(`${labelFor(kindOf(v))} '${v.name}': override for '${key}' has an empty equation.`);
        continue;
      }
      const result = parseEquation(eqnText, allNames);
      if (!result.ok) {
        errors.push(`${labelFor(kindOf(v))} '${v.name}': override for '${key}' — equation parse error — ${result.error}`);
      } else {
        checkEquationSubscripts(result.ast, `${v.name}[${key}]`, vSubs);
      }
    }
  }

  // E11: table functions are scalar-only for their auto-computed input;
  // per-element curves are selected by an explicit LOOKUP(table, x) inside a
  // matching arrayed equation.
  for (const tf of tableFunctions) {
    const inputVar = [...stocks, ...flows, ...auxiliaries, ...constants].find(v => v.id === tf.inputVariableId);
    if (hasSubscripts(inputVar)) {
      errors.push(`Table function '${tf.name}': input variable '${inputVar.name}' is subscripted — table functions do not yet support subscripted inputs.`);
    }
    const dims = tf.subscripts;
    if (dims !== undefined && !Array.isArray(dims)) {
      errors.push(`Table function '${tf.name}': "subscripts" must be an array of range ids.`);
    }
    const subs = Array.isArray(dims) ? dims : [];
    for (const rangeId of subs) {
      if (!rangeById[rangeId]) errors.push(`Table function '${tf.name}': references unknown subscript range '${rangeId}'.`);
    }
    if (subs.length > 0 && tf.inputVariableId) {
      errors.push(`Table function '${tf.name}': an arrayed table function must be called with LOOKUP(${tf.name}, x); it cannot auto-compute from an input variable.`);
    }
    if (tf.exceptTables !== undefined && subs.length === 0) {
      errors.push(`Table function '${tf.name}': has per-element curves but no "subscripts" saying which elements they belong to.`);
    }
    if (tf.exceptTables !== undefined) {
      if (!tf.exceptTables || typeof tf.exceptTables !== 'object' || Array.isArray(tf.exceptTables)) {
        errors.push(`Table function '${tf.name}': "exceptTables" must be an object keyed by element.`);
      } else {
        const validKeys = new Set(subs.length ? elementsOfSubscripts(subs, rangeById) : []);
        for (const [element, curve] of Object.entries(tf.exceptTables)) {
          if (!validKeys.has(element)) {
            errors.push(`Table function '${tf.name}': curve for '${element}' does not match a real element of its subscript range(s).`);
            continue;
          }
          if (curve !== undefined) checkTableCurve(curve, `Table function '${tf.name}' [${element}]`);
        }
      }
    }
  }

  // 3A (CR-08): table x-points must be finite, strictly increasing, and
  // duplicate-free — a duplicate x used to divide by zero inside
  // interpolateTable at run time, killing the run with an unrelated-looking
  // non-finite error, and unsorted points silently interpolate garbage.
  // Errors (not warnings) per the contract: errors block runtime errors.
  function checkTableCurve(xy, label) {
    if (!Array.isArray(xy)) return; // empty/missing tables interpolate to 0 by design — not this check's concern
    for (let i = 0; i < xy.length; i++) {
      const p = xy[i];
      if (!p || typeof p.x !== 'number' || !Number.isFinite(p.x) || typeof p.y !== 'number' || !Number.isFinite(p.y)) {
        errors.push(`${label}: point ${i + 1} has a non-numeric x or y value.`);
        continue;
      }
      if (i > 0 && xy[i - 1] && typeof xy[i - 1].x === 'number') {
        if (p.x === xy[i - 1].x) {
          errors.push(`${label}: duplicate x value ${p.x} — each x must appear once.`);
        } else if (p.x < xy[i - 1].x) {
          errors.push(`${label}: x values must be in increasing order (${xy[i - 1].x} is followed by ${p.x}).`);
        }
      }
    }
  }
  for (const tf of tableFunctions) checkTableCurve(tf.xyData, `Table function '${tf.name}'`);

  // Data series (ADR-047): one evidence record per seriesName, every series
  // usable by an equation, big series flagged.
  const dataSeriesByName = buildDataSeries({ evidence });
  const dataUse = new Map(); // series name -> { fallback, bare } across every equation
  {
    const seen = new Map();
    for (const e of evidence) {
      const name = typeof e?.seriesName === 'string' ? e.seriesName.trim() : '';
      if (!name) continue;
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        errors.push(`Evidence '${e.name || e.id}': series name '${name}' can't be written in a formula. Use letters, digits and underscores, starting with a letter or underscore (for example cap_unit_rate).`);
      }
      if (seen.has(name)) {
        errors.push(`Evidence '${e.name || e.id}': series name '${name}' is already used by '${seen.get(name)}'. Each series needs its own name.`);
      } else {
        seen.set(name, e.name || e.id);
      }
      if (!dataSeriesByName[name] || dataSeriesByName[name].evidenceId !== e.id) {
        if (!(e.dataPoints || []).some(p => p && Number.isFinite(p.time) && Number.isFinite(p.value))) {
          warnings.push(`Evidence '${e.name || e.id}': has series name '${name}' but no data points, so DATA(${name}) has nothing to read.`);
        }
      }
      if (e.between != null && e.between !== 'linear' && e.between !== 'step') {
        warnings.push(`Evidence '${e.name || e.id}': between '${e.between}' is not 'linear' or 'step'; linear is used.`);
      }
      if ((e.dataPoints || []).length > MAX_DATA_POINTS_WARNING) {
        warnings.push(`Evidence '${e.name || e.id}': ${(e.dataPoints || []).length} data points is a lot (over ${MAX_DATA_POINTS_WARNING}). The model travels in links, MCP files and published pages; aggregate to month or quarter when importing.`);
      }
    }
  }

  // LOOKUP(tableName, x) — first argument must name an actual table function
  const tableFnNames = new Set(tableFunctions.map(t => t.name));
  const allParsedASTs = [...Object.values(parsedStockInitials), ...Object.values(parsedFlows), ...Object.values(parsedAuxs)];
  for (const ast of allParsedASTs) {
    if (!ast) continue;
    function walk(node) {
      if (!node) return;
      if (node.type === 'Call' && node.name === 'LOOKUP') {
        if (!node.args[0] || node.args[0].type !== 'Var') {
          errors.push(`LOOKUP: first argument must be a table function name (not an expression).`);
        } else if (!tableFnNames.has(node.args[0].name)) {
          errors.push(`LOOKUP: '${node.args[0].name}' is not a table function.`);
        }
      }
      // DATA(series[, fallback]) — the first argument names an evidence
      // record's series (ADR-047). An unknown name would stop the run.
      if (node.type === 'Call' && node.name === 'DATA') {
        if (!node.args[0] || node.args[0].type !== 'Var') {
          errors.push(`DATA: first argument must be a data series name (not an expression).`);
        } else if (!dataSeriesByName[node.args[0].name]) {
          errors.push(`DATA: '${node.args[0].name}' is not a data series. Give an evidence record the series name '${node.args[0].name}' and import its numbers, or check the spelling.`);
        }
        if (node.args[0]?.type === 'Var') {
          const used = dataUse.get(node.args[0].name) || { fallback: false, bare: false };
          if (node.args.length > 1) used.fallback = true; else used.bare = true;
          dataUse.set(node.args[0].name, used);
        }
        if (node.args.length > 2) errors.push(`DATA: takes a series name and an optional fallback formula, not ${node.args.length} arguments.`);
      }
      // 3E (FN-02): DELAY_N/SMOOTH_N's order is fixed at state creation —
      // a computed order would silently freeze at its first value (the
      // exact frozen-parameter trap FN-03 just fixed for delay times), so
      // require a plain number literal.
      if (node.type === 'Call' && (node.name === 'DELAY_N' || node.name === 'SMOOTH_N')) {
        if (!node.args[2] || node.args[2].type !== 'Num') {
          errors.push(`${node.name}: the order (3rd argument) must be a plain number, e.g. ${node.name}(input, 6, 8).`);
        }
      }
      if (node.left) walk(node.left);
      if (node.right) walk(node.right);
      if (node.operand) walk(node.operand);
      if (node.args) node.args.forEach(walk);
    }
    walk(ast);
  }

  // E12: DATE referenced without calendar mode enabled. Calendar mode needs
  // BOTH a Start Date AND a calendar-capable Time unit (not "Unitless", the
  // model's default) — isCalendarModeEnabled is the single source of truth
  // for that, shared with the CSV export and the equation engine's own DATE
  // scope variable, so this stays in sync with what actually breaks at run
  // time. A Start Date with no matching time unit used to slip past this
  // check entirely: DATE would silently evaluate to 0 in every equation
  // (Number(null)), and CSV export would throw formatting a null date.
  if (!isCalendarModeEnabled(experimentDefaults)) {
    const reason = !experimentDefaults.startDate
      ? 'no Start Date is set for this model'
      : `the model's Time unit ("${experimentDefaults.timeUnit || 'Unitless'}") isn't a calendar unit`;
    const dateRefGroups = [
      [stocks, parsedStockInitials, 'stock'],
      [flows, parsedFlows, 'flow'],
      [auxiliaries, parsedAuxs, 'auxiliary'],
    ];
    for (const [vars, parsed, kind] of dateRefGroups) {
      for (const v of vars) {
        const ast = parsed[v.id];
        if (ast && getReferencedVariables(ast).has('DATE')) {
          errors.push(`${labelFor(kind)} '${v.name}': equation references DATE, but ${reason}. Set a Start Date and a calendar Time unit (not Unitless) in Run Settings, or remove the DATE reference.`);
        }
      }
    }
  }

  // Every blocking error is above this line; the warnings follow.
  if (errorsOnly) return { errors, warnings: [] };

  // W5: duplicate elements within a subscript range
  for (const r of subscriptRanges) {
    const dupes = r.elements.filter((e, i) => r.elements.indexOf(e) !== i);
    if (dupes.length > 0) warnings.push(`Subscript range '${r.name}': duplicate element name(s) ${[...new Set(dupes)].join(', ')}.`);
  }

  // W6: subscripted constant missing a value for one or more elements.
  // CR-40 (3J): reads through getSubscripts/elementsOfSubscripts — the
  // sanctioned accessors — instead of the legacy singular `.subscript`
  // field, so multi-dimensional constants (plural `subscripts`, composite
  // element keys) get the missing-element warning too. For 1-D constants
  // elementsOfSubscripts returns exactly the range's elements, unchanged.
  for (const c of constants) {
    if (!hasSubscripts(c)) continue;
    const elements = elementsOfSubscripts(getSubscripts(c), rangeById);
    const missing = elements.filter(e => c.value?.[e] === undefined);
    if (missing.length > 0) warnings.push(`Constant '${c.name}': no value set for element(s) ${missing.join(', ')} — defaults to 0.`);
    // Per-element slider bounds are a presentation setting, but a key for a
    // non-existent element would silently do nothing — say so.
    if (c.elementBounds !== undefined) {
      if (!c.elementBounds || typeof c.elementBounds !== 'object' || Array.isArray(c.elementBounds)) {
        warnings.push(`Constant '${c.name}': "elementBounds" must be an object keyed by element.`);
      } else {
        const valid = new Set(elements);
        for (const [element, bounds] of Object.entries(c.elementBounds)) {
          if (!valid.has(element)) {
            warnings.push(`Constant '${c.name}': bounds for '${element}' do not match a real element of its subscript range(s).`);
            continue;
          }
          if (!bounds || typeof bounds !== 'object') {
            warnings.push(`Constant '${c.name}' [${element}]: bounds must be an object with optional min/max.`);
            continue;
          }
          if ((bounds.min != null && !Number.isFinite(bounds.min)) || (bounds.max != null && !Number.isFinite(bounds.max))) {
            warnings.push(`Constant '${c.name}' [${element}]: min/max must be numbers.`);
          } else if (bounds.min != null && bounds.max != null && bounds.min > bounds.max) {
            warnings.push(`Constant '${c.name}' [${element}]: min is greater than max.`);
          }
        }
      }
    }
    if (c.elementDescriptions !== undefined) {
      if (!c.elementDescriptions || typeof c.elementDescriptions !== 'object' || Array.isArray(c.elementDescriptions)) {
        warnings.push(`Constant '${c.name}': "elementDescriptions" must be an object keyed by element.`);
      } else {
        const valid = new Set(elements);
        for (const [element, description] of Object.entries(c.elementDescriptions)) {
          if (!valid.has(element)) {
            warnings.push(`Constant '${c.name}': description for '${element}' does not match a real element of its subscript range(s).`);
          } else if (typeof description !== 'string') {
            warnings.push(`Constant '${c.name}' [${element}]: description must be text.`);
          }
        }
      }
    }
  }

  // W21: duplicate variable name — nothing in the model enforces name
  // uniqueness (see engine/variableUsage.js's isNameTaken/
  // countVariablesNamed), and two variables sharing a name make every
  // equation that references it ambiguous: parseEquation/scope[node.name]
  // resolve to whichever matching variable happens to be looked up,
  // silently, with no error at parse or run time. Defense-in-depth for
  // models saved before renameVariableEverywhere started refusing to
  // create this collision in the first place.
  {
    const nameCounts = new Map();
    for (const v of [...stocks, ...flows, ...auxiliaries, ...constants, ...tableFunctions]) {
      nameCounts.set(v.name, (nameCounts.get(v.name) || 0) + 1);
    }
    for (const [name, count] of nameCounts) {
      if (count > 1) {
        warnings.push(`'${name}' is used by ${count} variables — equations that reference it may resolve to the wrong one. Rename all but one to make it unique.`);
      }
    }
  }

  // ── Data coverage (ADR-047): does the series reach across the run? ───────────
  // Advisory only. A series read with a fallback is meant to end (history
  // then model), so only a bare DATA(series) is checked.
  {
    const runStart = Number(experimentDefaults.startTime ?? 0);
    const runStop = Number(experimentDefaults.stopTime ?? 100);
    const slack = Number(experimentDefaults.dt ?? 1) || 1; // a gap of under one step is not a gap
    for (const [name, use] of dataUse) {
      const series = dataSeriesByName[name];
      if (!series || !use.bare) continue;
      const first = series.points[0].time, last = series.points[series.points.length - 1].time;
      if (runStop - last > slack) {
        warnings.push(`Data series '${name}' ends at time ${last} but the run goes to ${runStop}, so DATA(${name}) holds its last value for ${runStop - last} time units. Add the model's own formula as the second argument, DATA(${name}, formula), to take over after the data ends.`);
      }
      if (first - runStart > slack) {
        warnings.push(`Data series '${name}' starts at time ${first} but the run starts at ${runStart}, so DATA(${name}) holds its first value until then.`);
      }
    }
  }

  // ── W7: Dimensional consistency (symbolic + dimensional — ADR-005/ADR-038) ───
  // A second pass over the AST already produced by parseEquation() above —
  // not a second equation grammar, see units.js. Warnings only; never blocks.
  {
    const unitScope = {};
    for (const v of [...stocks, ...flows, ...auxiliaries, ...constants, ...tableFunctions]) {
      unitScope[v.name] = parseUnitString(v.units ?? v.outputUnits);
    }
    // A mismatch message that says WHICH kind of mismatch it is. Before
    // the unit registry (ADR-038) there was only one kind — "incompatible
    // units" — so adding "people/month" to "people/year" read as a
    // dimensional error when it is a scale error, and the modeller had no
    // idea how far off the value was.
    function describeMismatch(left, right, op) {
      const cmp = compareUnits(left, right);
      if (cmp.status === 'scale') {
        return `equation combines units of the same dimension but different scale '${formatUnit(left)}' and '${formatUnit(right)}' via '${op}' — they differ by a factor of ${formatUnitFactor(unitFactorMagnitude(cmp.factor))}, so the values are not directly addable.`;
      }
      return `equation combines incompatible units '${formatUnit(left)}' and '${formatUnit(right)}' via '${op}'.`;
    }
    // `declared` is the variable's own units. When the equation's inferred
    // units are known and differ from them, that is the classic
    // units check: the right-hand side must match the left-hand side. Silent
    // when either side is unknown, and for a bare number (a literal has no
    // unit of its own to contradict the declaration).
    function reportMismatches(ast, ownerLabel, declared) {
      if (!ast) return;
      const { unit, mismatches } = inferUnits(ast, unitScope);
      for (const m of mismatches) {
        warnings.push(`${ownerLabel}: ${describeMismatch(m.left, m.right, m.op)}`);
      }
      if (mismatches.length || declared === undefined || declared === UNKNOWN || unit === UNKNOWN) return;
      if (hasScalingLiteral(ast)) return;
      const cmp = compareUnits(unit, declared);
      if (cmp.status === 'scale') {
        warnings.push(`${ownerLabel}: declared as '${formatUnit(declared)}' but its equation works out to '${formatUnit(unit)}' — the same dimension on a different scale, a factor of ${formatUnitFactor(unitFactorMagnitude(cmp.factor))} apart.`);
      } else if (cmp.status === 'incompatible') {
        warnings.push(`${ownerLabel}: declared as '${formatUnit(declared)}' but its equation works out to '${formatUnit(unit)}'.`);
      }
    }
    // DATA(series) carries the unit of its evidence record (ADR-047).
    for (const [name, series] of Object.entries(dataSeriesByName)) {
      if (series.unit != null && String(series.unit).trim() !== '') unitScope[`__data:${name}`] = parseUnitString(series.unit);
    }
    for (const s of stocks) if (parsedStockInitials[s.id]) reportMismatches(parsedStockInitials[s.id], `${labelFor('stock')} '${s.name}'`, unitScope[s.name]);
    for (const f of flows) if (parsedFlows[f.id]) reportMismatches(parsedFlows[f.id], `${labelFor('flow')} '${f.name}'`, unitScope[f.name]);
    for (const a of auxiliaries) if (parsedAuxs[a.id]) reportMismatches(parsedAuxs[a.id], `${labelFor('auxiliary')} '${a.name}'`, unitScope[a.name]);

    // 3H (FN-10): the single most valuable SD units invariant — each
    // flow's units must equal its stock's units per model time unit
    // (people stock + weeks time → flows in people/week). Only checked
    // when the model has a real time unit and both sides parse; warnings
    // only, like every other units check (ADR-005: advisory, never
    // blocks). Synonyms/case are already canonicalised at parse time, so
    // 'People/Weeks' vs 'people/week' can't false-positive.
    const timeSym = canonicalTimeSymbol(experimentDefaults.timeUnit);
    if (timeSym) {
      const stockById = Object.fromEntries(stocks.map(s => [s.id, s]));
      const perTime = { [timeSym]: -1 };
      for (const f of flows) {
        const flowU = unitScope[f.name];
        if (flowU === UNKNOWN) continue;
        for (const stockId of [f.sourceStockId, f.destStockId]) {
          const s = stockId && stockById[stockId];
          if (!s) continue;
          const stockU = unitScope[s.name];
          if (stockU === UNKNOWN) continue;
          const expected = { ...stockU };
          for (const [k, v] of Object.entries(perTime)) expected[k] = (expected[k] || 0) + v;
          for (const k of Object.keys(expected)) if (expected[k] === 0) delete expected[k];
          const cmp = compareUnits(flowU, expected);
          if (cmp.status === 'equal') continue;
          if (cmp.status === 'scale') {
            // Same dimension, wrong scale: the flow is measured in a
            // different time basis from the stock it feeds. That is a
            // real modelling error, but it is a *different* error from
            // "these units make no sense together", and the difference
            // is the size of the mistake — so the message says by how
            // much the numbers are off.
            warnings.push(`${labelFor('flow')} '${f.name}' (${formatUnit(flowU)}): is measured in the same dimension as its ${labelFor('stock').toLowerCase()}'s units per time unit but on a different scale — '${s.name}' (${formatUnit(stockU)}) per ${timeSym} → ${formatUnit(expected)}, which differs by a factor of ${formatUnitFactor(unitFactorMagnitude(cmp.factor))}.`);
            break;
          }
          warnings.push(`${labelFor('flow')} '${f.name}' (${formatUnit(flowU)}): should be measured in its ${labelFor('stock').toLowerCase()}'s units per time unit — '${s.name}' (${formatUnit(stockU)}) per ${timeSym} → ${formatUnit(expected)}.`);
          break; // one warning per flow, not one per attached stock
        }
      }

      // 3H (FN-10): a delay/smoothing time constant carries the model's
      // time unit. Narrow by design: only a plain variable reference as
      // the 2nd argument, with known units, is checked — literals have no
      // units and expressions are inferred elsewhere.
      const delayFnNames = new Set(['DELAY1', 'DELAY3', 'SMOOTH', 'SMOOTH3', 'DELAY_FIXED', 'DELAY_N', 'SMOOTH_N']);
      const timeUnitMap = { [timeSym]: 1 };
      function checkDelayTimeUnits(ast, ownerLabel) {
        if (!ast) return;
        function walk(node) {
          if (!node) return;
          if (node.type === 'Call' && delayFnNames.has(node.name) && node.args[1]?.type === 'Var') {
            const argU = unitScope[node.args[1].name];
            if (argU !== UNKNOWN && argU !== undefined) {
              const cmp = compareUnits(argU, timeUnitMap);
              if (cmp.status === 'scale') {
                warnings.push(`${ownerLabel}: ${node.name}'s time constant '${node.args[1].name}' (${formatUnit(argU)}) is in the right dimension but the wrong scale — the model's time unit is ${timeSym}, a factor of ${formatUnitFactor(unitFactorMagnitude(cmp.factor))} different.`);
              } else if (cmp.status !== 'equal') {
                warnings.push(`${ownerLabel}: ${node.name}'s time constant '${node.args[1].name}' (${formatUnit(argU)}) should carry the model's time unit (${timeSym}).`);
              }
            }
          }
          if (node.left) walk(node.left);
          if (node.right) walk(node.right);
          if (node.operand) walk(node.operand);
          if (node.args) node.args.forEach(walk);
        }
        walk(ast);
      }
      for (const f of flows) if (parsedFlows[f.id]) checkDelayTimeUnits(parsedFlows[f.id], `${labelFor('flow')} '${f.name}'`);
      for (const a of auxiliaries) if (parsedAuxs[a.id]) checkDelayTimeUnits(parsedAuxs[a.id], `${labelFor('auxiliary')} '${a.name}'`);
    }
  }

  // ── W8: Unknown sub-model reference (cosmetic only — never blocks) ───────────
  // Reads subModelId/subModels (see docs/decisions/ADR-024-sub-models.md);
  // falls back to the legacy sectorId/sectors names for a modelJson that
  // hasn't been through normalizeSubModels yet (e.g. a raw test fixture).
  // See docs/decisions/ADR-007-sectors.md for why this can never block a run
  // — organizational grouping has zero effect on simulation correctness.
  {
    const subModels = modelJson.subModels || modelJson.sectors || [];
    const subModelIds = new Set(subModels.map(s => s.id));
    for (const v of [...stocks, ...flows, ...auxiliaries, ...constants, ...(modelJson.tableFunctions || [])]) {
      const subModelId = v.subModelId ?? v.sectorId;
      if (subModelId && !subModelIds.has(subModelId)) {
        warnings.push(`'${v.name}': references a sub-model that no longer exists.`);
      }
    }
  }

  // ── W8b: Dangling/misplaced headline variable (cosmetic only — never blocks) ─
  // A sub-model's headlineVariableId (the variable whose sparkline+value
  // represents it when collapsed in Run view — ADR-024) may point at a
  // deleted variable, or at one that's since been moved out of the
  // sub-model. Neither can affect simulation correctness, only the
  // collapsed-container display, so this is a warning like W8, not an error.
  {
    const allVars = [...stocks, ...flows, ...auxiliaries, ...constants, ...(modelJson.tableFunctions || [])];
    const allVarIds = new Set(allVars.map(v => v.id));
    for (const sm of (modelJson.subModels || [])) {
      if (!sm.headlineVariableId) continue;
      if (!allVarIds.has(sm.headlineVariableId)) {
        warnings.push(`Sub-model '${sm.name}': headline variable no longer exists.`);
        continue;
      }
      const headlineVar = allVars.find(v => v.id === sm.headlineVariableId);
      if ((headlineVar.subModelId ?? headlineVar.sectorId) !== sm.id) {
        warnings.push(`Sub-model '${sm.name}': headline variable '${headlineVar.name}' is no longer a member of this sub-model.`);
      }
    }
  }

  // ── W8c: Declared sub-model interface crossed without a port (never blocks) ─
  // ADR-042: a sub-model that has declared its interface keeps its
  // boundary through ports. A crossing that skips one is a modelling
  // finding, not a simulation error: the engine runs the flat model either
  // way. Includes an input port whose units differ from its source's.
  for (const sm of (modelJson.subModels || [])) {
    if (!sm) continue;
    for (const issue of subModelInterfaceIssues(modelJson, sm.id)) warnings.push(issue.message);
  }

  // ── W9: Reserved-word variable name (collides with a logical operator) ───────
  {
    const RESERVED_WORDS = new Set(['AND', 'OR', 'NOT']);
    for (const v of [...stocks, ...flows, ...auxiliaries, ...constants]) {
      if (RESERVED_WORDS.has(v.name)) {
        warnings.push(`'${v.name}': this name is a reserved word (used for logical operators in equations) and cannot be referenced in any equation. Please rename it.`);
      }
    }
  }

  // ── W24: unbracketed minus before a power (-x^2) ─────────────────────────────
  // Loop (like Vensim and Excel) applies the minus first, so -x^2 is (-x)^2:
  // 9 for x = 3, where standard maths and many other tools give -9. The result
  // is not wrong, but a modeller who expects the other reading gets a quietly
  // different number, so say how it is read. Brackets make the intent explicit.
  {
    const UNARY_MINUS_POWER = /(?:^|[(,+\-*/^<>=]\s*)-\s*(?:\d+\.?\d*|[A-Za-z_][A-Za-z0-9_]*)\s*\^/;
    for (const v of [...stocks.map(x => [x, x.initialEquation]), ...flows.map(x => [x, x.equation]), ...auxiliaries.map(x => [x, x.equation])]) {
      const [el, text] = v;
      if (typeof text === 'string' && UNARY_MINUS_POWER.test(text)) {
        warnings.push(`'${el.name}': "${text.trim()}" has a minus directly before a power. Loop applies the minus first, so -x^2 means (-x)^2, the same as Vensim and Excel but not as in standard maths, where it means -(x^2). Add brackets to say which you intend.`);
      }
    }
  }

  // ── W25: run length is not a whole number of steps ───────────────────────────
  // The integrator takes round((stop - start) / dt) steps, so stop 1 at dt 0.3
  // quietly ends at 0.9 and stop 1 at dt 0.4 ends at 1.2. The last results are
  // then not the ones at the stop time.
  {
    const dtv = Number(experimentDefaults.dt ?? 0.25);
    const t0 = Number(experimentDefaults.startTime ?? 0);
    const t1 = Number(experimentDefaults.stopTime ?? 100);
    if (dtv > 0 && Number.isFinite(t0) && Number.isFinite(t1) && t1 > t0) {
      const ratio = (t1 - t0) / dtv;
      if (Math.abs(ratio - Math.round(ratio)) > 1e-6) {
        const endsAt = Number((t0 + Math.round(ratio) * dtv).toPrecision(6));
        warnings.push(`Experiment: the run from ${t0} to ${t1} is not a whole number of steps of ${dtv}, so it ends at ${endsAt}, not ${t1}. Choose a stop time that is a whole multiple of the step.`);
      }
    }
  }

  // ── W26: DELAY_FIXED time is not a whole number of steps ──────────────────────
  // A pipeline delay holds a whole number of steps, so DELAY_FIXED(x, 1.4) at
  // DT 0.25 is really 1.5 and gives different numbers from the one written.
  {
    const dtv = Number(experimentDefaults.dt ?? 0.25);
    if (dtv > 0) {
      for (const el of [...flows, ...auxiliaries]) {
        if (!el.equation) continue;
        const r = parseEquation(el.equation, allNames);
        if (!r.ok) continue;
        for (const c of getDelayCalls(r.ast)) {
          if (c.name !== 'DELAY_FIXED' || !(c.time > 0)) continue;
          const ratio = c.time / dtv;
          if (Math.abs(ratio - Math.round(ratio)) > 1e-6) {
            const used = Number((Math.max(1, Math.round(ratio)) * dtv).toPrecision(6));
            warnings.push(`'${el.name}': DELAY_FIXED time ${c.time} is not a whole number of steps of ${dtv}, so the delay actually used is ${used}. Choose a delay that is a whole multiple of the step.`);
          }
        }
      }
    }
  }

  // ── W27: PULSE with a width typed as 0 ───────────────────────────────────────
  // PULSE(h, start, 0) is on for no time, so it gives nothing. Vensim reads a
  // zero width as a one-step pulse, so a model brought over from Vensim, or
  // written by someone expecting a quick kick, will not do what was meant.
  // Only a literal 0 is flagged: a width held in a variable that happens to be
  // 0 (no promotion this run) is correctly no pulse and says nothing.
  {
    const hasZeroWidthPulse = (node) => {
      if (!node || typeof node !== 'object') return false;
      if (node.type === 'Call' && node.name === 'PULSE' && node.args?.[2]?.type === 'Num' && node.args[2].value === 0) return true;
      return [node.left, node.right, node.operand, ...(node.args || [])].some(hasZeroWidthPulse);
    };
    for (const el of [...flows, ...auxiliaries]) {
      if (!el.equation) continue;
      const r = parseEquation(el.equation, allNames);
      if (r.ok && hasZeroWidthPulse(r.ast)) {
        warnings.push(`'${el.name}': PULSE with a width of 0 is on for no time, so it gives no pulse at all. (Vensim treats a width of 0 as a pulse one step long.) Give the width you want, for example the length of one step.`);
      }
    }
  }

  // ── W1: Missing units ─────────────────────────────────────────────────────────
  for (const v of [...stocks, ...flows, ...auxiliaries, ...constants]) {
    if (!v.units || v.units.trim() === '') {
      warnings.push(`${labelFor(kindOf(v))} '${v.name}': no units defined. Dimensional analysis skipped.`);
    }
  }

  // ── W2: DT too large relative to shortest delay ───────────────────────────────
  // Judged against each first-order stage, not the delay as written: DELAY3
  // is three lags of T/3 and DELAY_N(x, T, N) is N of T/N, and an explicit
  // Euler step blows up once DT is about twice a stage's time constant, so
  // DELAY_N(x, 2, 20) at DT 0.25 diverged to 1e23 with no warning when only
  // T=2 was compared.
  if (experimentDefaults.dt && experimentDefaults.dt > 0) {
    let shortest = null; // { time, stages, stage }
    const allEqs = [
      ...flows.map(f => f.equation),
      ...auxiliaries.map(a => a.equation),
    ];
    for (const eq of allEqs) {
      if (!eq) continue;
      const r = parseEquation(eq, allNames);
      if (!r.ok) continue;
      const tcs = [
        ...getDelayCalls(r.ast).map(c => ({ time: c.time, stages: c.stages })),
        ...namedTimeConstants(r.ast, constants, canonicalTimeSymbol(experimentDefaults.timeUnit)),
      ];
      for (const tc of tcs) {
        if (!(tc.time > 0)) continue;
        const stage = tc.time / tc.stages;
        if (!shortest || stage < shortest.stage) shortest = { ...tc, stage };
      }
    }
    if (shortest && experimentDefaults.dt > shortest.stage / 4) {
      const nice = n => Number(Number(n).toPrecision(3));
      const unstable = experimentDefaults.dt >= 2 * shortest.stage;
      const staged = shortest.stages > 1 ? ` (it runs as ${shortest.stages} stages of ${nice(shortest.stage)} each)` : '';
      warnings.push(`DT=${experimentDefaults.dt} may be too large for delay time ${nice(shortest.time)}${staged}. Consider DT ≤ ${nice(shortest.stage / 4)}.${unstable ? ' At this DT the delay is numerically unstable and its output will grow without bound.' : ''}`);
    }
  }

  // ── W3: Orphaned variable (aux not referenced anywhere and not in outputs) ────
  // "In outputs" means "curated into an output group OR still on the flat
  // list" — outputsOf is the one accessor for that question (outputGroups.js).
  // Reading only experimentDefaults.outputVariables would report every
  // variable curated solely into a group as an orphan.
  const outputIds = new Set(outputsOf(modelJson));
  // A table function's lookup input is a real reference too — but it's stored
  // as inputVariableId (a variable id), not as equation text, so an equation
  // walk can never see it. Any aux feeding a table function's x-axis counts
  // as referenced even if no equation mentions it by name.
  const tableInputIds = new Set(tableFunctions.map(t => t.inputVariableId).filter(Boolean));

  // CR-39 (3J): reference detection walks the ASTs already parsed above
  // (getReferencedVariables), never raw equation text — the old substring
  // scan marked an aux named 'rate' as "referenced" by an equation that
  // only mentioned 'growth_rate'. Referencing contexts: flow and auxiliary
  // equations, stock INITIAL equations (an aux may exist solely to seed a
  // stock — that's real work, not an orphan), and per-element equation
  // overrides. Kept as (ownerId, refs) pairs so a variable can't count as
  // its own reference. Also shared with the W22 drift check below.
  const referenceSets = [];
  for (const s of stocks) if (parsedStockInitials[s.id]) referenceSets.push([s.id, getReferencedVariables(parsedStockInitials[s.id])]);
  for (const f of flows) if (parsedFlows[f.id]) referenceSets.push([f.id, getReferencedVariables(parsedFlows[f.id])]);
  for (const a of auxiliaries) if (parsedAuxs[a.id]) referenceSets.push([a.id, getReferencedVariables(parsedAuxs[a.id])]);
  for (const v of [...stocks, ...flows, ...auxiliaries]) {
    for (const eqnText of Object.values(v.exceptEquations || {})) {
      const r = eqnText ? parseEquation(eqnText, allNames) : null;
      if (r?.ok) referenceSets.push([v.id, getReferencedVariables(r.ast)]);
    }
  }

  for (const a of auxiliaries) {
    if (outputIds.has(a.id)) continue;
    if (tableInputIds.has(a.id)) continue;
    const referenced = referenceSets.some(([ownerId, refs]) => ownerId !== a.id && refs.has(a.name));
    if (!referenced) {
      warnings.push(`${labelFor('auxiliary')} '${a.name}': not referenced by any other variable and not declared as an output.`);
    }
  }

  // ── W22: Equation ↔ causal-link drift (3J/FN-18) ─────────────────────────────
  // equationCausalLinks.js's sync is add-only by design: committing an
  // equation ADDS missing arrows but never removes one when a reference is
  // edited away (an arrow may validly precede its formula — CLD-first
  // sketching is normal SD practice). The cost is silent drift: a stale
  // arrow keeps telling a story the equations no longer back. Sync-created
  // and hand-drawn links carry no provenance field and are
  // indistinguishable, so the warning is phrased neutrally — either the
  // equation is missing a real dependency or the arrow is stale; only the
  // modeller knows which. Scope: only links INTO equation-bearing targets
  // (flows/auxiliaries) whose equation parsed. An arrow into a stock or
  // constant is conceptual by nature (stocks change via their flows, not an
  // equation of their own), an empty-equation target is a CLD sketch, and a
  // parse failure is already an E2 error above.
  {
    const varById = new Map([...stocks, ...flows, ...auxiliaries, ...constants, ...tableFunctions].map(v => [v.id, v]));
    const equationTargets = new Map([...flows.map(f => [f.id, parsedFlows[f.id]]), ...auxiliaries.map(a => [a.id, parsedAuxs[a.id]])]);
    const refsByTargetId = new Map(); // default equation + per-element overrides, merged
    for (const [ownerId, refs] of referenceSets) {
      const set = refsByTargetId.get(ownerId) || new Set();
      for (const n of refs) set.add(n);
      refsByTargetId.set(ownerId, set);
    }
    for (const link of causalLinks) {
      const from = varById.get(link.fromId);
      const to = varById.get(link.toId);
      if (!from || !to) continue;
      if (!equationTargets.has(to.id)) continue; // stock/constant/table target — conceptual arrow
      if (!to.equation || !to.equation.trim() || !equationTargets.get(to.id)) continue; // sketch, or parse error already reported
      if (!refsByTargetId.get(to.id)?.has(from.name)) {
        warnings.push(`Causal link '${from.name}' → '${to.name}': the equation for '${to.name}' doesn't reference '${from.name}' — either the equation is missing this dependency, or the arrow is stale.`);
      }
    }

    // ── W23: causal-link polarity contradicts a determinate inference (4B/FN-16) ─
    // A sibling check to W22, same neutral framing: `inferPolarity` (see
    // polarityInference.js/ADR-034) only ever returns a real sign for
    // equations it's actually sure about — a wrong '+'/'-' here means the
    // stored polarity was set by hand (or synced before 4B existed) and now
    // disagrees with what the equation's own sign says. Scope: only the
    // DEFAULT equation is inference-checked (not per-element overrides —
    // a per-element sign disagreeing with the default is a rarer, more
    // ambiguous case than this scorecard-level check is meant to catch).
    // 'unknown' inferences never warn — silence, not a false accusation,
    // when the equation is genuinely too nonlinear to sign-check.
    {
      const constantValues = modelPolarityContext(modelJson);
      for (const link of causalLinks) {
        if (!['+', '-', 'unknown'].includes(link.polarity)) continue;
        const from = varById.get(link.fromId);
        const to = varById.get(link.toId);
        if (!from || !to) continue;
        const targetAst = equationTargets.get(to.id);
        if (!targetAst) continue; // stock/constant/table target, sketch, or parse error — same scope as W22
        const inferred = inferPolarity(targetAst, from.name, constantValues);
        if (inferred !== 'unknown' && inferred !== link.polarity) {
          warnings.push(`Causal link '${from.name}' → '${to.name}' (${link.polarity}): the equation for '${to.name}' implies '${inferred}' here — the arrow's polarity may be out of date.`);
        }
      }
    }
  }

  // ── W4: Unconnected stock ─────────────────────────────────────────────────────
  for (const s of stocks) {
    const hasFlow = flows.some(f => f.sourceStockId === s.id || f.destStockId === s.id);
    if (!hasFlow) {
      warnings.push(`${labelFor('stock')} '${s.name}': has no ${labelFor('flow').toLowerCase()}s. Should this be a ${labelFor('constant').toLowerCase()}?`);
    }
  }

  // ── W10, W12, W13: Backing-link-aware checks ──────────────────────────────────
  // backingLinks is the single generic connector between evidence/assumption
  // records and any target element (stock/flow/variable/causal_link/
  // reference_mode/feedback_loop) — see docs/decisions/ADR-017. Loop
  // membership comes from detectLoops (src/engine/loops.js), computed once
  // here and reused by both the centrality and contested-assumption checks.
  {
    // Loop finding is the expensive part of validation, and the library runs
    // validation for every model card. W12 only needs "is this link in 2 or
    // more loops?", so it gets a small cap; the full enumeration is run only
    // when something refers to a specific loop (a backing link on a feedback
    // loop, or a contested assumption that could span loops), because a
    // capped list could miss the loop being referred to. Equation-only
    // models also need uncertainty and dependency coverage checks.
    const refersToLoops = backingLinks.some(b => b.targetType === 'feedback_loop')
      || (assumptions.some(a => a.contested) && backingLinks.some(b => b.targetType === 'causal_link'));
    const detected = detectLoops(modelJson, refersToLoops ? {} : { maxLoops: VALIDATION_LOOP_CAP });
    const { reinforcing, balancing } = detected;
    const allLoops = [...reinforcing, ...balancing];

    // Reported by link, not by loop: on a large model a few unsigned links sit
    // in hundreds of loops (see polarityUncertainty.js).
    polarityUncertainty = summarisePolarityUncertainty(modelJson, detected);
    if (polarityUncertainty) warnings.push(polarityUncertaintyWarning(polarityUncertainty));

    // W10: every backing link's record and target must resolve to something real.
    const evidenceIdSet = new Set(evidence.map(e => e.id));
    const assumptionIdSet = new Set(assumptions.map(a => a.id));
    // Resolve synthetic dependency backing targets independently of the cycle
    // cap: a valid dependency may occur only in loops beyond that cap.
    const dependencyTargetIds = new Set(causalLinks.map(l => l.id));
    const dependencyVariables = new Map([...stocks, ...flows, ...auxiliaries, ...constants].map(v => [v.name, v]));
    const dependencyNames = new Set([...dependencyVariables.keys(), ...(modelJson.tableFunctions || []).map(t => t.name), 'TIME', 'DATE']);
    const flowTargetIds = new Set(flows.map(f => f.id));
    for (const to of [...flows, ...auxiliaries]) {
      if (!to.equation) continue;
      const parsed = parseEquation(to.equation, dependencyNames);
      if (!parsed.ok) continue;
      for (const name of getComputeDependencies(parsed.ast)) {
        const from = dependencyVariables.get(name);
        if (!from || from.id === to.id || constants.includes(from)) continue;
        dependencyTargetIds.add(flowTargetIds.has(to.id) && from.id === to.sourceStockId ? `__pipe__${to.id}__in` : `__eq__${from.id}__${to.id}`);
      }
    }
    for (const flow of flows) {
      if (flow.sourceStockId) dependencyTargetIds.add(`__pipe__${flow.id}__feedback`);
      if (flow.destStockId) dependencyTargetIds.add(`__pipe__${flow.id}__out`);
    }
    const targetIdSets = {
      stock: new Set(stocks.map(s => s.id)),
      flow: new Set(flows.map(f => f.id)),
      variable: new Set([...auxiliaries, ...constants].map(v => v.id)),
      causal_link: dependencyTargetIds,
      reference_mode: new Set(referenceModes.map(r => r.id)),
      feedback_loop: new Set(allLoops.map(l => l.stableId)),
    };
    for (const bl of backingLinks) {
      const recordIdSet = bl.recordType === 'evidence' ? evidenceIdSet : bl.recordType === 'assumption' ? assumptionIdSet : null;
      if (!recordIdSet) {
        warnings.push(`Backing link '${bl.id}': unknown recordType '${bl.recordType}'.`);
      } else if (!recordIdSet.has(bl.recordId)) {
        warnings.push(`Backing link '${bl.id}': references unknown ${bl.recordType} record '${bl.recordId}'.`);
      }
      const targetIdSet = targetIdSets[bl.targetType];
      if (!targetIdSet) {
        warnings.push(`Backing link '${bl.id}': unknown targetType '${bl.targetType}'.`);
      } else if (!targetIdSet.has(bl.targetId)) {
        warnings.push(`Backing link '${bl.id}': targetId '${bl.targetId}' does not match any ${bl.targetType}.`);
      }
    }

    // W12: a causal link inside 2+ feedback loops with no backing link
    // (evidence or assumption) backing it — these silently drive model
    // behavior the most.
    // Built once: W13 below needs "which loops is this link in?" for every
    // causal link a contested assumption backs, and a scan of every loop per
    // link took two seconds on a model with 10,000 loops.
    const loopsByLinkId = new Map();
    for (const loop of allLoops) {
      for (const linkId of loop.linkIds) {
        const list = loopsByLinkId.get(linkId);
        if (list) list.push(loop.stableId); else loopsByLinkId.set(linkId, [loop.stableId]);
      }
    }
    const loopCountByLinkId = {};
    for (const [linkId, list] of loopsByLinkId) loopCountByLinkId[linkId] = list.length;
    const backedCausalLinkIds = new Set(backingLinks.filter(a => a.targetType === 'causal_link').map(a => a.targetId));
    const dependencyLinks = new Map(causalLinks.map(l => [l.id, l]));
    for (const loop of allLoops) for (let i = 0; i < loop.linkIds.length; i++) {
      const id = loop.linkIds[i];
      if (!dependencyLinks.has(id)) dependencyLinks.set(id, { id, fromId: loop.nodeIds[i], toId: loop.nodeIds[(i + 1) % loop.nodeIds.length] });
    }
    const dependencyLabels = new Map([...stocks, ...flows, ...auxiliaries, ...constants].map(v => [v.id, v.name]));
    // A flow's edge into its own stock (`__pipe__{flow}__out` into the
    // destination, `__pipe__{flow}__feedback` out of the source) is stock-flow
    // accounting: the stock integrates its flows by definition. It makes no
    // causal claim of its own, so it is never asked for backing. The claims
    // that drive the flow (its equation's inputs, including `__pipe__{flow}__in`)
    // are still checked.
    const isStockAccountingEdge = id => id.startsWith('__pipe__') && (id.endsWith('__out') || id.endsWith('__feedback'));
    for (const link of dependencyLinks.values()) {
      if (isStockAccountingEdge(link.id)) continue;
      const loopCount = loopCountByLinkId[link.id] || 0;
      if (loopCount >= 2 && !backedCausalLinkIds.has(link.id)) {
        warnings.push(`Causal link '${dependencyLabels.get(link.fromId) || link.fromId}' → '${dependencyLabels.get(link.toId) || link.toId}': participates in ${detected.truncated ? 'at least ' : ''}${loopCount} feedback loops but has no evidence or assumption backing it.`);
      }
    }

    // W13: a contested assumption whose backed targets span 2+ distinct
    // loops — either directly (targetType: feedback_loop) or via a causal
    // link that belongs to those loops.
    const backingByAssumptionId = new Map();
    for (const bl of backingLinks) {
      if (bl.recordType !== 'assumption') continue;
      const list = backingByAssumptionId.get(bl.recordId);
      if (list) list.push(bl); else backingByAssumptionId.set(bl.recordId, [bl]);
    }
    for (const assumption of assumptions) {
      if (!assumption.contested) continue;
      const touchedLoopStableIds = new Set();
      for (const bl of backingByAssumptionId.get(assumption.id) || []) {
        if (bl.targetType === 'feedback_loop') {
          touchedLoopStableIds.add(bl.targetId);
        } else if (bl.targetType === 'causal_link') {
          for (const stableId of loopsByLinkId.get(bl.targetId) || []) touchedLoopStableIds.add(stableId);
        }
      }
      if (touchedLoopStableIds.size >= 2) {
        const name = assumption.name || assumption.id;
        warnings.push(`Assumption '${name}' is contested and affects ${touchedLoopStableIds.size} different feedback loops — disagreement here has outsized downstream effect.`);
      }
    }
  }

  // ── W11: Reference mode variableId must name a real variable ─────────────────
  {
    const allVarIds = new Set([...stocks, ...flows, ...auxiliaries, ...constants].map(v => v.id));
    for (const rm of referenceModes) {
      if (rm.variableId && !allVarIds.has(rm.variableId)) {
        warnings.push(`Reference mode '${rm.id}': variableId '${rm.variableId}' does not match any ${labelFor('stock').toLowerCase()}, ${labelFor('flow').toLowerCase()}, ${labelFor('auxiliary').toLowerCase()}, or ${labelFor('constant').toLowerCase()}.`);
      }
    }
  }

  // ── W14: Orphaned evidence/assumption record (backs nothing) ─────────────────
  {
    const referencedRecordIds = new Set(backingLinks.map(a => a.recordId));
    for (const e of evidence) {
      if (!referencedRecordIds.has(e.id)) warnings.push(`Evidence '${e.name || e.id}': not attached to anything (orphaned record).`);
    }
    for (const a of assumptions) {
      if (!referencedRecordIds.has(a.id)) warnings.push(`Assumption '${a.name || a.id}': not attached to anything (orphaned record).`);
    }
  }

  // ── W15: Stale evidence ────────────────────────────────────────────────────────
  // Assumptions are governed by their "contested" flag, not a date check —
  // staleness only applies to evidence (dateCaptured/lastVerified).
  {
    const staleAfterMonths = backingLinkSettings.staleEvidenceMonths ?? 12;
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - staleAfterMonths);
    for (const e of evidence) {
      const checkDate = e.lastVerified || e.dateCaptured;
      if (!checkDate) continue;
      const parsed = new Date(checkDate);
      if (isNaN(parsed.getTime())) continue;
      if (parsed < cutoff) {
        warnings.push(`Evidence '${e.name || e.id}': last verified ${checkDate}, more than ${staleAfterMonths} month(s) ago — consider re-verifying.`);
      }
    }
  }

  // ── Data due an update (ADR-047 §4) ──────────────────────────────────────────
  {
    const niceDate = iso => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    const today = new Date().toISOString().slice(0, 10);
    for (const d of staleDataSeries({ evidence }, today)) {
      warnings.push(`Data is due an update: '${d.name}' has data to ${niceDate(d.asOf)}, updated ${d.expectedUpdate}, and was due ${niceDate(d.due)}. Re-import it from the latest file.`);
    }
  }

  // ── W16-W20: Empirical data / reference-mode sketch validation ────────────────
  {
    const stopTime = experimentDefaults.stopTime ?? 0;
    const evidenceIdSet = new Set(evidence.map(e => e.id));

    function checkPoints(points, label, isSeries = false) {
      if (!Array.isArray(points) || points.length === 0) return;
      const seenTimes = new Set();
      for (const p of points) {
        if (!p || typeof p !== 'object') {
          warnings.push(`${label}: contains an invalid point.`);
          continue;
        }
        if (typeof p.time !== 'number' || !Number.isFinite(p.time)) {
          warnings.push(`${label}: point has non-numeric time.`);
        }
        if (typeof p.value !== 'number' || !Number.isFinite(p.value)) {
          warnings.push(`${label}: point has non-numeric value.`);
        }
        if (Number.isFinite(p.time)) {
          if (seenTimes.has(p.time)) {
            warnings.push(`${label}: duplicate time ${p.time}.`);
          }
          seenTimes.add(p.time);
          // 3D (FN-23): the symmetric check — a data point before the
          // run's start time can never be compared against results.
          const startTime = Number(experimentDefaults.startTime ?? 0);
          // A data series is meant to span more than the run (history before
          // it, a forecast past it); coverage has its own warnings.
          if (isSeries) continue;
          if (startTime !== 0 && p.time < startTime) {
            warnings.push(`${label}: time ${p.time} is before startTime (${startTime}).`);
          }
          if (stopTime > 0 && p.time > stopTime) {
            warnings.push(`${label}: time ${p.time} exceeds stopTime (${stopTime}).`);
          }
        }
      }
    }

    for (const e of evidence) {
      if (e.dataPoints && e.dataPoints.length > 0) {
        const name = e.name || e.id;
        checkPoints(e.dataPoints, `Evidence '${name}' dataPoints`, !!(typeof e.seriesName === 'string' && e.seriesName.trim()));
        if (e.type && e.type !== 'data') {
          warnings.push(`Evidence '${name}': has dataPoints but type is '${e.type}' — consider changing type to 'data'.`);
        }
      }
    }

    for (const rm of referenceModes) {
      if (rm.sketchData && rm.sketchData.length > 0) {
        checkPoints(rm.sketchData, `Reference mode '${rm.id}' sketchData`);
      }
      if (rm.evidenceId && !evidenceIdSet.has(rm.evidenceId)) {
        warnings.push(`Reference mode '${rm.id}': evidenceId '${rm.evidenceId}' does not match any evidence record.`);
      }
    }
  }

  // ── W24/W25: Formula shape and restating aliases (advisory, never blocking) ───
  // A 27-variable formula must still save: these are notes for a reader, not a
  // rule about what a model may contain. The measurements live in
  // src/engine/formulaShape.js so the Design panel and the assessor can show
  // the same findings, worded once — `findingWarning` is the only place this
  // text is built.
  for (const finding of [...shapeFindings(modelJson), ...thinVariableFindings(modelJson)]) {
    warnings.push(findingWarning(finding));
  }

  return polarityUncertainty ? { errors, warnings, polarityUncertainty } : { errors, warnings };
}
