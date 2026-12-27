// Euler and RK4 integration loops.
// Evaluates auxiliaries in topological dependency order, then flows, then stocks.
// Returns a complete ResultObject.
//
// Subscripted (array) variables — see docs/decisions/ADR-004-subscripts.md and
// Phase 3 of the engine-expansion plan (multi-dimensional subscripts).
// A subscripted stock/flow/auxiliary/constant is evaluated once per composite
// element of its subscript dimensions (a single element name for a
// 1-dimensional variable, e.g. "East"; a '|'-joined composite key for 2+
// dimensions, e.g. "East|Widget" — see subscriptUtils.js), using the SAME
// equation text for every element ("apply-to-all"), UNLESS an except-clause
// (`exceptEquations`) overrides that one specific element with its own
// equation text. Within that per-element evaluation, a bare (unbracketed)
// reference to another variable subscripted on EXACTLY the same dimensions,
// in the same declared order, resolves to that variable's value at the
// current composite element; Var[ElementA, ElementB, ...] always resolves to
// one specific element regardless of context. Dependency tracking
// (topologicalSort) stays at the whole-variable level, not per-element —
// deliberately out of scope (see ADR-004) — but DOES union a variable's
// default equation with every except-clause equation, since either can
// introduce a real dependency edge.

import { buildDataSeries, seriesReadByModel } from './dataSeries.js';
import { evaluateEquation, evaluateCompiled, getComputeDependencies, parseEquation, getDelayTimeConstants, usesDelayOrInitial, usesStochastic } from './equations.js';
import { cachedTopologicalSort } from './modelCache.js';
// distributions.js is a leaf module (imports nothing), so a static import
// here is cycle-safe — the inlined createPrng copy at the bottom of this
// file predates that observation and stays for now (CR-24, Phase 5).
import { sampleNormal, sampleUniform, sampleTriangular, sampleExponential, samplePoisson, sampleLognormal, pinkNoiseStep } from './distributions.js';
import { createDelay, createStatefulState } from './delays.js';
import { initialEvaluableAuxNames } from './initialEvaluation.js';
import { interpolateTable } from './tableInterpolation.js';
import { wholeDayCountForTime } from './calendarTime.js';
import { getSubscripts, hasSubscripts, subscriptsEqualOrdered, elementsOfSubscripts } from './subscriptUtils.js';
import { tooManyStepsMessage } from './runLimits.js';

// Every node left over after Kahn's algorithm has at least one dependency that
// is also left over (otherwise its in-degree would have hit zero), so walking
// "first remaining dependency" from any leftover node must eventually revisit a
// node — that revisit closes a genuine cycle. Walking from each leftover node
// and de-duplicating by member set yields the distinct loops (capped, since a
// big tangled model can have a combinatorial number of them and the first few
// are what the modeller needs). `deps[a]` holds what `a` depends on, so the
// walk runs against data flow; each cycle is reversed so it reads in the
// direction values actually propagate (a → b means "b uses a").
const MAX_REPORTED_CYCLES = 3;
function findDependencyCycles(deps, remaining) {
  const cycles = [];
  const seen = new Set();
  for (const start of remaining) {
    const path = [];
    const index = new Map();
    let cur = start;
    while (cur !== undefined && !index.has(cur)) {
      index.set(cur, path.length);
      path.push(cur);
      cur = [...deps[cur]].find(d => remaining.has(d));
    }
    if (cur === undefined) continue; // unreachable by the argument above; stay safe
    const cycle = path.slice(index.get(cur)).reverse();
    const key = [...cycle].sort().join('\u0000');
    if (seen.has(key)) continue;
    seen.add(key);
    cycles.push(cycle);
    if (cycles.length >= MAX_REPORTED_CYCLES) break;
  }
  return cycles;
}

function describeCycles(loops) {
  const paths = loops.map(c => [...c, c[0]].join(' → '));
  const body = paths.length === 1 ? paths[0] : paths.map((p, i) => `(${i + 1}) ${p}`).join('; ');
  return `${body}. Every feedback loop must pass through a stock — SMOOTH, DELAY and other delay functions do not break a loop in this engine. ` +
    'Fix it by routing one link through a stock (e.g. an "expected"/"perceived" level that adjusts toward the value) or by basing the quantity on something outside the loop.';
}

// ── Topological sort of auxiliaries, flows, and table functions ─────────────
// These three are the "computed fresh every step" variables — unlike
// stocks (integrated state, already known before this pool runs) and
// constants (fixed). Any of the three can reference either of the other
// two (e.g. a flow referencing another flow's current value, or a bare
// reference to a table function's auto-computed value — see
// evaluateAuxsAndFlows below), so all three must be ordered together, not
// auxiliaries alone.
export function topologicalSort(auxiliaries, flows, constants, stocks = [], tableFunctions = []) {
  // Build name→id map for all variables (stocks and constants too — any of
  // the three pool members can reference them and still need correct
  // dependency ordering relative to each other).
  const nameToId = {};
  for (const a of auxiliaries) nameToId[a.name] = a.id;
  for (const c of constants) nameToId[c.name] = c.id;
  for (const f of flows) nameToId[f.name] = f.id;
  for (const s of stocks) nameToId[s.name] = s.id;
  for (const t of tableFunctions) nameToId[t.name] = t.id;
  const allNames = new Set(Object.keys(nameToId));

  const pool = [...auxiliaries, ...flows, ...tableFunctions];
  const computeIds = new Set(pool.map(v => v.id));
  const byId = {};
  for (const v of pool) byId[v.id] = v;

  // Build the dependency graph: auxiliaries/flows depend on whatever their
  // equation references (within the pool); a table function depends on
  // just its own input variable, if that's itself pool member (a stock or
  // constant input needs no ordering — already available beforehand).
  // getComputeDependencies (not the more general getReferencedVariables)
  // deliberately excludes a LOOKUP(tableName, x) call's tableName argument:
  // LOOKUP reads that table function's static data directly, never its own
  // auto-computed scope value, so it creates no ordering requirement — using
  // the general helper here would add a spurious edge and could manufacture
  // a false "circular dependency" out of a model with no real cycle (e.g.
  // A = LOOKUP(TF, 5), TF driven by B, B = A * 2: real order is A → B → TF,
  // but a spurious A → TF edge plus the real TF → B and B → A edges reads
  // as a cycle).
  const deps = {}; // id → Set of ids it depends on
  for (const id of computeIds) deps[id] = new Set();

  function unionRefsFrom(eqnText, v) {
    if (!eqnText) return;
    const result = parseEquation(eqnText, allNames);
    if (!result.ok) return;
    const refs = getComputeDependencies(result.ast);
    for (const ref of refs) {
      if (ref === 'TIME' || ref === 'DATE') continue;
      const refId = nameToId[ref];
      if (refId && computeIds.has(refId) && refId !== v.id) {
        deps[v.id].add(refId);
      }
    }
  }

  for (const v of [...auxiliaries, ...flows]) {
    unionRefsFrom(v.equation, v);
    // Except-clause (per-element override) equations can introduce a
    // dependency the default equation doesn't have — a cycle that only
    // exists through an override must still be caught here, not just at
    // per-element eval time.
    for (const eqnText of Object.values(v.exceptEquations || {})) unionRefsFrom(eqnText, v);
  }
  for (const tf of tableFunctions) {
    if (tf.inputVariableId && computeIds.has(tf.inputVariableId)) {
      deps[tf.id].add(tf.inputVariableId);
    }
  }

  // Kahn's algorithm
  const sorted = [];
  const degree = {};
  for (const id of computeIds) degree[id] = deps[id].size;
  const queue = [];
  for (const id of computeIds) { if (degree[id] === 0) queue.push(id); }

  while (queue.length > 0) {
    const id = queue.shift();
    sorted.push(id);
    // Find all nodes that depended on this id
    for (const [otherId, depSet] of Object.entries(deps)) {
      if (depSet.has(id)) {
        degree[otherId]--;
        if (degree[otherId] === 0) queue.push(otherId);
      }
    }
  }

  if (sorted.length !== computeIds.size) {
    // Cycle detected. `remaining` is every node Kahn's algorithm couldn't
    // order — the cycle members PLUS everything merely downstream of one
    // (which is most of a large model), so listing it tells the user almost
    // nothing. Report the actual loops instead, as readable paths.
    const sortedSet = new Set(sorted);
    const remaining = new Set([...computeIds].filter(id => !sortedSet.has(id)));
    const loops = findDependencyCycles(deps, remaining).map(c => c.map(id => byId[id]?.name ?? id));
    const err = new Error(
      `Circular dependency detected among auxiliaries, flows, or table functions: ${describeCycles(loops)}`
    );
    err.cycles = loops; // names, in data-flow order, first node not repeated at the end
    throw err;
  }

  return sorted; // ordered list of auxiliary/flow/table-function IDs
}

// ── Main integration entry point ──────────────────────────────────────────────
// The comparisons a stop rule may use (experimentDefaults.stopWhen). `=` and
// `==` are the same test on purpose: a stop is written by hand or by an
// assistant, and neither should have to know which spelling this file chose.
const STOP_OPERATORS = {
  '<': (a, b) => a < b,
  '<=': (a, b) => a <= b,
  '>': (a, b) => a > b,
  '>=': (a, b) => a >= b,
  '=': (a, b) => a === b,
  '==': (a, b) => a === b,
  '!=': (a, b) => a !== b,
};

export function runModel(model, config) {
  const {
    stopTime = 100,
    dt = 0.25,
    integrationMethod = 'rk4',
    warmupPeriod = 0,
    seed = 42,
    stochasticTerms = false,
    outputVariables = [],
    startDate = null,
    timeUnit = 'unitless',
    // 3D (FN-23): INITIAL TIME — the run's TIME axis starts here, not at a
    // hardcoded 0. Calendar-year models (2020–2050) no longer need mental
    // rebasing, and STEP/PULSE timings in imported models keep their
    // absolute meaning. startDate anchors at t = startTime (DATE measures
    // elapsed time from the start of the run).
    startTime = 0,
    // 3D (FN-01): SAVEPER — snapshot recording cadence, decoupled from the
    // integration step. null/undefined → record every DT step (exactly the
    // pre-3D behaviour). Snapped to a whole multiple of DT (validator
    // enforces; runModel rounds defensively) and implemented as an integer
    // step-index modulo, never a float remainder on t — accumulated float
    // drift would skip or duplicate frames.
    savePer = null,
    // Loop analysis (ADR-040): also record, at every saved step, what each
    // scalar DELAY/SMOOTH/INITIAL/TREND/random call returned, its
    // arguments and (exponential delays) its stage levels — the state a
    // finished run otherwise doesn't keep. Off for every ordinary run.
    traceCalls = false,
    // Stop rule (experimentDefaults.stopWhen): end the run when one of the
    // model's own variables crosses a value — { variableId, operator,
    // threshold }. The condition logic, and any latch, lives in the model's
    // equations, so this is one comparison rather than a second expression
    // language. A stopped run is a shorter run: the series end at the stop
    // step, and meta.stopped says which variable and when.
    stopWhen = null,
    // Called as onProgress(stepsDone, stepsTotal) about every 1% of the
    // run, so a worker can report a long run's progress. Reads nothing
    // back; the run's numbers are the same with or without it.
    onProgress = null,
    // Phase 5d: evaluate equations through compiled closures
    // (compileEquation in equations.js) instead of walking each parse tree.
    // The numbers are the same either way — tests/engine/compileEquation.test.js
    // runs every model both ways — so false is only for that comparison.
    compiledEquations = true,
  } = config;
  const evaluate = compiledEquations ? evaluateCompiled : evaluateEquation;

  // Guard against a bad DT/stopTime reaching the step loop below — the
  // validator's E6 check (dt <= 0) only covers the model's own saved
  // experimentDefaults; buildModel's `config` argument can override dt/
  // stopTime programmatically (scenarios, sensitivity sweeps, Monte Carlo)
  // with no re-validation, and a dt of 0 makes nSteps = Math.round(stopTime
  // / dt) evaluate to Infinity — the step loop below (`step <= nSteps`)
  // then never terminates, hanging the worker forever instead of failing
  // with a clear error.
  if (!Number.isFinite(dt) || dt <= 0) {
    throw new Error(`DT must be a positive, finite number (got ${dt}).`);
  }
  if (!Number.isFinite(stopTime)) {
    throw new Error(`Stop time must be a finite number (got ${stopTime}).`);
  }
  if (!Number.isFinite(startTime)) {
    throw new Error(`Start time must be a finite number (got ${startTime}).`);
  }
  if (startTime >= stopTime) {
    throw new Error(`Start time (${startTime}) must be less than stop time (${stopTime}).`);
  }
  if (!Number.isFinite((stopTime - startTime) / dt)) {
    throw new Error(`Stop time (${stopTime}), start time (${startTime}) and DT (${dt}) combine to a non-finite step count.`);
  }
  {
    const tooLong = tooManyStepsMessage(startTime, stopTime, dt);
    if (tooLong) throw new Error(tooLong);
  }
  if (savePer != null && (!Number.isFinite(savePer) || savePer <= 0)) {
    throw new Error(`Save interval (SAVEPER) must be a positive, finite number (got ${savePer}).`);
  }
  // Whole-multiple-of-DT snapping (validator rejects non-multiples with a
  // proper message; this is the defensive path for programmatic configs).
  const saveEvery = savePer == null ? 1 : Math.max(1, Math.round(savePer / dt));

  const {
    stocks = [],
    flows = [],
    auxiliaries = [],
    constants = [],
    tableFunctions = [],
    subscriptRanges = [],
  } = model;

  // ── Subscript ranges ──────────────────────────────────────────────────────────
  const rangeById = {};
  for (const r of subscriptRanges) rangeById[r.id] = r;

  const nameToSubscripts = {}; // name → rangeId[] (see subscriptUtils.js)
  for (const v of [...stocks, ...flows, ...auxiliaries, ...constants]) {
    const subs = getSubscripts(v);
    for (const rangeId of subs) {
      if (!rangeById[rangeId]) throw new Error(`Variable '${v.name}': references unknown subscript range '${rangeId}'.`);
    }
    if (subs.length > 0) nameToSubscripts[v.name] = subs;
  }
  const elementsOf = (subscriptIds) => elementsOfSubscripts(subscriptIds, rangeById);

  // ── Build name→value map for constants (scalar vs. subscripted) ──────────────
  const constValues = {};      // name → number
  const constArrayValues = {}; // name → { compositeElement: number }
  for (const c of constants) {
    if (hasSubscripts(c)) constArrayValues[c.name] = { ...(c.value || {}) };
    else constValues[c.name] = Number(c.value ?? 0);
  }

  // ── Build all variable name sets ─────────────────────────────────────────────
  const allVarNames = new Set([
    ...stocks.map(s => s.name),
    ...flows.map(f => f.name),
    ...auxiliaries.map(a => a.name),
    ...constants.map(c => c.name),
    ...tableFunctions.map(t => t.name),
    'TIME', 'DATE',
  ]);

  // ── Parse all equations once ─────────────────────────────────────────────────
  function parseOrThrow(eq, varName) {
    const r = parseEquation(eq || '0', allVarNames);
    if (!r.ok) throw new Error(`${varName}: equation parse error — ${r.error}`);
    return r.ast;
  }

  // { default: ast, exceptions?: { [compositeElement]: ast } } — except-
  // clauses (per-element equation overrides) are parsed once here, same as
  // every other equation, not re-parsed per step/element.
  function parseWithExceptions(eq, exceptEquations, varName) {
    const parsed = { default: parseOrThrow(eq, varName) };
    if (exceptEquations && Object.keys(exceptEquations).length > 0) {
      parsed.exceptions = {};
      for (const [key, eqnText] of Object.entries(exceptEquations)) {
        parsed.exceptions[key] = parseOrThrow(eqnText, `${varName}[${key}]`);
      }
    }
    return parsed;
  }

  const stockASTs = {};
  for (const s of stocks) {
    stockASTs[s.id] = { initial: parseWithExceptions(s.initialEquation || '0', s.exceptEquations, s.name) };
  }
  const flowASTs = {};
  for (const f of flows) {
    flowASTs[f.id] = parseWithExceptions(f.equation || '0', f.exceptEquations, f.name);
  }
  const auxASTs = {};
  for (const a of auxiliaries) {
    auxASTs[a.id] = parseWithExceptions(a.equation || '0', a.exceptEquations, a.name);
  }

  // Selects the AST for one composite element: its own override if one
  // exists, otherwise the variable's default (apply-to-all) equation.
  function astForElement(parsed, element) {
    return parsed.exceptions?.[element] ?? parsed.default;
  }

  // Table function lookup (id-keyed for existing usage, name-keyed for LOOKUP)
  const tableMap = {};
  const tableByName = {};
  for (const tf of tableFunctions) { tableMap[tf.id] = tf; tableByName[tf.name] = tf; }

  // ── Topological order for auxiliaries, flows, and table functions ──────────
  // Computed once (the model's structure is fixed for the whole run), then
  // reused for every step/RK4 sub-step in evaluateAuxsAndFlows below.
  let computeOrder = [];
  try {
    // Cached per model structure (modelCache.js): every variant of a
    // batch shares one order. Read-only from here on.
    computeOrder = cachedTopologicalSort(auxiliaries, flows, constants, stocks, tableFunctions);
  } catch (e) {
    throw e; // cycle detected — propagate
  }
  // needsResolver: does this variable's equation (default OR any
  // except-clause override) contain a DELAY/SMOOTH/INITIAL call anywhere?
  // Computed once here, not per step — evaluateAuxsAndFlows uses it to skip
  // building a `resolvers` object (closures, allocated fresh) for equations
  // that will never call resolveDelay/resolveInitial, since that function
  // runs on the hottest path in the engine (every id, every RK4 sub-stage).
  function needsResolverFor(ast) {
    // 3A (CR-10): stochastic calls need a resolver now too — their
    // per-outer-step draw cache lives behind resolvers.sampleDraw.
    const needs = a => usesDelayOrInitial(a) || usesStochastic(a);
    if (needs(ast.default)) return true;
    if (ast.exceptions) for (const ex of Object.values(ast.exceptions)) if (needs(ex)) return true;
    return false;
  }
  const computeById = {};
  for (const a of auxiliaries) computeById[a.id] = { kind: 'aux', ref: a, ast: auxASTs[a.id], needsResolver: needsResolverFor(auxASTs[a.id]) };
  for (const f of flows) computeById[f.id] = { kind: 'flow', ref: f, ast: flowASTs[f.id], needsResolver: needsResolverFor(flowASTs[f.id]) };
  for (const tf of tableFunctions) computeById[tf.id] = { kind: 'tableFunction', ref: tf };

  // ── PRNG ─────────────────────────────────────────────────────────────────────
  let rng = null;
  if (stochasticTerms) {
    const { createPrng } = await_import_distributions();
    rng = createPrng(seed);
  }

  // ── Delays registry ───────────────────────────────────────────────────────────
  // Delays are discovered at runtime — we manage them per flow/auxiliary
  // using a simple registry keyed by (variableId, [element,] callIndex)
  const delayStates = {}; // key → delay state

  const delayEpochs = {}; // key → drawEpoch of the last evaluation that set its input
  const delayWarnedKeys = new Set(); // per-call-site DELAY_FIXED drift warnings, pushed once each
  let warnedEulerDelaysUnderRk4 = false;

  function getOrCreateDelay(key, fnName, dArgs) {
    const currentInput = dArgs[0] ?? 0;
    const T = dArgs[1] ?? 1;
    // 3E (FN-02): DELAY_N/SMOOTH_N carry their order as the 3rd argument
    // and the optional initial as the 4th; every other delay's optional
    // initial is the 3rd (the CR-04 plumbing, now documented for
    // DELAY1/DELAY3/SMOOTH/SMOOTH3 too and aliased as DELAY1I etc.).
    const isOrderN = fnName === 'DELAY_N' || fnName === 'SMOOTH_N';
    const order = isOrderN ? Math.max(1, Math.round(dArgs[2] ?? 1)) : undefined;
    const initialOverride = isOrderN ? dArgs[3] : dArgs[2];
    if (!delayStates[key]) {
      // Vensim/Stella semantics: a delay initialises to its input's own
      // first value, not a hardcoded 0 — a model already at equilibrium
      // (e.g. DELAY1(Orders, 4) where Orders starts steady) starts there
      // too, instead of showing a spurious startup transient ramping up
      // from zero. DELAY_FIXED's documented third argument overrides that
      // default explicitly when the caller wants a different starting
      // buffer value.
      const initialValue = initialOverride !== undefined ? initialOverride : currentInput;
      delayStates[key] = createDelay(fnName, initialValue, T, dt, order);
      // 3A (FN-03/ADR-002): delay states advance by Euler regardless of
      // the outer integration method — an accepted trade-off that degrades
      // RK4's order for delay-heavy models and previously lived only in a
      // code comment. Surfaced once per run, the first time any delay is
      // created under RK4.
      if (integrationMethod === 'rk4' && !warnedEulerDelaysUnderRk4) {
        warnedEulerDelaysUnderRk4 = true;
        warnings.push('DELAY/SMOOTH functions advance by Euler steps even under RK4 — for delay-heavy models, results are first-order accurate in DT.');
      }
    }
    const state = delayStates[key];
    // RK4 evaluates every equation four times per outer step (k1..k4, the
    // last at t+dt). A delay advances by ONE Euler step per outer step, so
    // it must integrate the input as of the step's start (k1), exactly as
    // Euler does. Taking the k4 value made every delay run one DT short.
    const firstThisStep = delayEpochs[key] !== drawEpoch;
    delayEpochs[key] = drawEpoch;
    if (!firstThisStep) return state.output();
    if (state.setDelayTime) {
      // 3A (FN-03/D3): exponential delays track a time-varying T (e.g. a
      // stock-dependent average_lifespan) instead of freezing it at its
      // first value.
      state.setDelayTime(T);
    } else if (!delayWarnedKeys.has(key) && Math.abs(T - state.capturedDelayTime) > 1e-9) {
      // DELAY_FIXED's pipeline buffer is physically sized at creation —
      // a drifting T can't be honoured, so say so instead of silently
      // using the captured value.
      delayWarnedKeys.add(key);
      warnings.push(`DELAY_FIXED: delay time changed from ${state.capturedDelayTime} to ${T} during the run — a fixed pipeline delay keeps its initial delay time; use DELAY1/DELAY3 for a variable delay.`);
    }
    state.setInput(currentInput);
    return state.output();
  }

  // ── INITIAL() registry ──────────────────────────────────────────────────────
  // A "captured yet" latch, not a `t === 0` check: RK4's own sub-stepping
  // (k1/k2/k3/k4) calls evaluateAuxsAndFlows several times per outer step at
  // different t values, but only the very first evaluation this run should
  // ever be captured — a latch keyed by presence-in-object is correct
  // regardless of integration method or how many times a given position gets
  // evaluated, where a `t === 0` check would coincidentally also work today
  // (only step 0's k1 sub-stage is ever at t===0) but relies on that
  // coincidence rather than stating the actual invariant.
  const initialStates = {}; // key → captured value

  // 3A (CR-07): `getFresh` is a lazy thunk (see equations.js's INITIAL
  // branch) — invoked only on first capture, so an argument that throws on
  // its FIRST evaluation propagates a real error, while one that only
  // starts throwing later in the run can't abort a run whose INITIAL was
  // captured long ago (it's simply never evaluated again).
  function getOrCreateInitial(key, getFresh) {
    if (!(key in initialStates)) initialStates[key] = getFresh();
    return initialStates[key];
  }

  // ── Stochastic draw cache (3A, CR-10) ─────────────────────────────────────
  // One draw per (call site, element, outer step): RK4 evaluates every
  // equation four times per step (k1..k4), and NORMAL()/UNIFORM() used to
  // draw fresh noise in each sub-stage — RK4 over discontinuous noise is
  // not a valid integration scheme (results depended on integrator
  // internals, not just seed+dt). The cache is keyed by the same
  // parse-time callIndex identity delays use (robust to IF_THEN_ELSE
  // branches diverging between sub-stages, unlike a draw-order tape), and
  // invalidated by bumping drawEpoch once per OUTER step, so k2-k4 reuse
  // k1's draw and every new step draws fresh.
  const drawCache = {}; // key → { epoch, value }
  let drawEpoch = 0;

  function getOrCreateDraw(key, fnName, sArgs) {
    const hit = drawCache[key];
    if (hit && hit.epoch === drawEpoch) return hit.value;
    // ADR-049: PINK_NOISE carries state between steps. It starts at its
    // mean the first time the call site is evaluated and then advances one
    // exact first-order step per outer step (several at once if the call
    // site went unevaluated, e.g. inside an IF branch), so its statistics
    // do not depend on DT or on which branch ran.
    const value = fnName === 'PINK_NOISE'
      ? (hit ? pinkNoiseStep(hit.value, sArgs[0], sArgs[1], sArgs[2], dt, rng, drawEpoch - hit.epoch) : sArgs[0])
      : sampleByName(fnName, sArgs);
    drawCache[key] = { epoch: drawEpoch, value };
    return value;
  }

  function sampleByName(fnName, sArgs) {
    switch (fnName) {
      case 'NORMAL': return sampleNormal(sArgs[0], sArgs[1], rng);
      case 'UNIFORM': return sampleUniform(sArgs[0], sArgs[1], rng);
      // 3E (FN-13): the new samplers, same per-outer-step caching.
      case 'TRIANGULAR': return sampleTriangular(sArgs[0], sArgs[1], sArgs[2], rng);
      case 'EXPONENTIAL': return sampleExponential(sArgs[0], rng);
      case 'POISSON': return samplePoisson(sArgs[0], rng);
      case 'LOGNORMAL': return sampleLognormal(sArgs[0], sArgs[1], rng);
      default: throw new Error(`Unknown stochastic function: ${fnName}`);
    }
  }

  // ── Stateful non-delay builtins (3E, FN-02) ───────────────────────────────
  // TREND/FORECAST/NPV/SAMPLE_IF_TRUE — created per call site on first
  // evaluation (capturing initial arguments), evaluated with fresh
  // arguments every pass, advanced by Euler once per outer step alongside
  // the delays (the same ADR-002 trade-off, covered by the same run
  // warning). SAMPLE_IF_TRUE additionally receives drawEpoch so its latch
  // commits exactly once per outer step.
  const statefulStates = {};

  function getOrCreateStateful(key, fnName, args) {
    if (!statefulStates[key]) statefulStates[key] = createStatefulState(fnName, args);
    return statefulStates[key].evaluate(args, drawEpoch);
  }

  // ── Call trace (ADR-040, traceCalls only) ─────────────────────────────────
  // The latest value of each scalar call site, stamped with the evaluation
  // it came from; collectSnapshot copies those stamped by the snapshot's own
  // evaluation (a call in an IF_THEN_ELSE branch not taken this step gets
  // NaN, not a stale value from an earlier step or an RK4 sub-stage).
  const callTrace = traceCalls ? {} : null;
  const callLatest = traceCalls ? {} : null;
  let evalCount = 0;
  function traced(varId, callIndex, fn, out, args, state) {
    const key = `${varId}#${callIndex}`;
    callLatest[key] = {
      varId, callIndex, fn, out, args: args ? args.slice() : null,
      levels: state?.levels ? state.levels() : null,
      lagSteps: state?.lagSteps ?? null,
      stamp: evalCount,
    };
    return out;
  }

  // ── Uniflow clamp + conservation-safe nonNegative stocks (3C, ADR-032) ────
  const uniflowWarnedIds = new Set();
  function warnUniflowClamped(ref) {
    if (uniflowWarnedIds.has(ref.id)) return;
    uniflowWarnedIds.add(ref.id);
    warnings.push(`Flow '${ref.name}' computed a negative rate and was clamped at zero — it is one-way (uniflow). Mark it two-way (biflow) if reverse flow is intended.`);
  }

  const conservationWarnedKeys = new Set();
  // 3C (FN-05/D8): constrain a nonNegative stock's outflows BEFORE
  // integration instead of zeroing the stock after it. The old post-hoc
  // clamp (applyClamps below, kept as a float-dust backstop) violated
  // conservation: the overdrawing outflow still delivered its full value
  // downstream, creating material from nothing. Here, when a step's
  // projected outflows would overdraw the stock, every POSITIVE outflow of
  // that stock is scaled by one common factor so the stock lands at
  // exactly 0 (Stella semantics) — and because the scaled flow value is
  // what reaches computeNetRates for BOTH its stocks, the destination
  // receives exactly what the source gave up. Single pass in declaration
  // order: scaling stock A's outflow reduces stock B's inflow, which can
  // (rarely) newly overdraw B within the same step — the applyClamps
  // backstop still catches that residue rather than iterating to a
  // fixpoint. Auxiliaries computed earlier in the same evaluation saw the
  // unscaled flow value (they were already evaluated in topological
  // order); the recorded time series sees the applied (scaled) value.
  const anyNonNegativeStock = stocks.some(s => s.nonNegative);
  function constrainOutflowsForNonNegative(stockVals, flowValues, effDt) {
    if (!anyNonNegativeStock) return;
    for (const s of stocks) {
      if (!s.nonNegative) continue;
      const sSubs = getSubscripts(s);
      if (sSubs.length === 0) {
        let posOut = 0, rest = 0;
        for (const f of flows) {
          const v = flowValues[f.id];
          if (typeof v !== 'number') continue; // arrayed flow on a scalar stock — computeNetRates ignores it too
          if (f.destStockId === s.id) rest += v;
          if (f.sourceStockId === s.id) {
            if (v > 0) posOut += v;
            else rest += -v; // a negative biflow "outflow" is really an inflow
          }
        }
        if (posOut <= 0) continue;
        const projected = stockVals[s.id] + effDt * (rest - posOut);
        if (projected >= 0) continue;
        const allowedOut = rest + stockVals[s.id] / effDt;
        const factor = Math.min(1, Math.max(0, allowedOut / posOut));
        for (const f of flows) {
          if (f.sourceStockId === s.id && typeof flowValues[f.id] === 'number' && flowValues[f.id] > 0) {
            flowValues[f.id] *= factor;
          }
        }
        if (!conservationWarnedKeys.has(s.id)) {
          conservationWarnedKeys.add(s.id);
          warnings.push(`Stock '${s.name}': outflows were limited to what the stock could supply (non-negative, conservation-safe).`);
        }
      } else {
        for (const e of elementsOf(sSubs)) {
          let posOut = 0, rest = 0;
          for (const f of flows) {
            const fv = flowValues[f.id];
            if (typeof fv !== 'object' || fv === null) continue;
            const v = fv[e] ?? 0;
            if (f.destStockId === s.id) rest += v;
            if (f.sourceStockId === s.id) {
              if (v > 0) posOut += v;
              else rest += -v;
            }
          }
          if (posOut <= 0) continue;
          const projected = stockVals[s.id][e] + effDt * (rest - posOut);
          if (projected >= 0) continue;
          const allowedOut = rest + stockVals[s.id][e] / effDt;
          const factor = Math.min(1, Math.max(0, allowedOut / posOut));
          for (const f of flows) {
            const fv = flowValues[f.id];
            if (f.sourceStockId === s.id && typeof fv === 'object' && fv !== null && (fv[e] ?? 0) > 0) {
              fv[e] *= factor;
            }
          }
          const key = `${s.id}|${e}`;
          if (!conservationWarnedKeys.has(key)) {
            conservationWarnedKeys.add(key);
            warnings.push(`Stock '${s.name}[${e}]': outflows were limited to what the stock could supply (non-negative, conservation-safe).`);
          }
        }
      }
    }
  }

  // ── Scope helpers ─────────────────────────────────────────────────────────────
  // Base scope: TIME, scalar constants, and bare bindings for non-subscripted
  // stocks only. Subscripted variables are never bound bare in the base scope —
  // they're reached either via buildElementScope (same-range bare reference)
  // or via scope.__arrays (Var[Element] bracket syntax, any range).
  //
  // The constants and lookup tables are the same on every pass, so they are
  // built once per run here and each pass's scope inherits them. Copying them
  // on every pass duplicated every constant once per Euler step and four times
  // per RK4 step. A pass now writes only TIME, DATE and the stock bindings.
  // A constant named TIME keeps winning over the clock, as it did when the
  // constants were copied after TIME.
  const dataSeries = buildDataSeries(model);
  const constScope = { ...constValues, __tableFunctions: tableByName, __dataSeries: dataSeries, __subscriptRanges: rangeById, __subscriptsByName: nameToSubscripts };
  const timeIsConstant = Object.prototype.hasOwnProperty.call(constValues, 'TIME');
  function buildScope(stockVals, t) {
    const scope = Object.create(constScope);
    if (!timeIsConstant) scope.TIME = t;
    // wholeDayCountForTime returns null when timeUnit has no calendar
    // meaning (e.g. the model's default, 'unitless') even with a startDate
    // set — leaving scope.DATE unset in that case (rather than assigning
    // the null) means a DATE reference hits evaluateEquation's normal
    // "not found in scope" error instead of silently coercing to 0 via
    // Number(null). The validator's E12 check is the primary guard against
    // this ever reaching a run, but this is what actually protects a model
    // that reaches here some other way (e.g. a direct engine call).
    if (startDate) {
      // 3D (FN-23): DATE measures elapsed time from the run's start —
      // startDate anchors at t = startTime, not at an absolute t of 0.
      const dateVal = wholeDayCountForTime(t - startTime, timeUnit);
      if (dateVal != null) scope.DATE = dateVal;
    }
    for (const s of stocks) {
      if (!hasSubscripts(s)) scope[s.name] = stockVals[s.id] ?? 0;
    }
    return scope;
  }

  // Per-element scope for evaluating one composite element of a variable
  // subscripted on `ownerSubscripts` (its own rangeId[], in declared order):
  // every OTHER array variable subscripted on EXACTLY those same dimensions,
  // in the same order, is rebound bare to its value at `element` — the
  // locked "strict, no auto-broadcast" semantics (see subscriptUtils.js's
  // subscriptsEqualOrdered doc comment for why this is order-sensitive, not
  // a set comparison). Everything else is unchanged.
  //
  // The element scope inherits from the base scope rather than copying it.
  // Copying meant every element of every arrayed variable, on every
  // evaluation, duplicated every constant and every value computed so far;
  // on the electricity supplier model (89 arrayed variables over 4
  // segments) that was 89% of a six-minute run. Only the same-subscript
  // bindings are own properties now, and the names that can need one are
  // worked out once per run.
  const sameSubscriptNames = new Map(); // ownerSubscripts key → names subscripted exactly like it
  function namesSubscriptedLike(ownerSubscripts) {
    const key = ownerSubscripts.join('|');
    let names = sameSubscriptNames.get(key);
    if (!names) {
      names = Object.keys(nameToSubscripts).filter(n => subscriptsEqualOrdered(nameToSubscripts[n], ownerSubscripts));
      sameSubscriptNames.set(key, names);
    }
    return names;
  }
  function buildElementScope(baseScope, arraysSnapshot, ownerSubscripts, element) {
    const scope = Object.create(baseScope);
    for (const name of namesSubscriptedLike(ownerSubscripts)) {
      const arr = arraysSnapshot[name];
      if (arr !== undefined) scope[name] = arr[element] ?? 0;
    }
    scope.__ownerSubscripts = ownerSubscripts;
    scope.__ownerElement = element;
    return scope;
  }

  // ── Initial stock values ──────────────────────────────────────────────────────
  const stockValues = {};
  {
    const initialScope = { TIME: startTime, ...constValues, __tableFunctions: tableByName, __dataSeries: dataSeries, __subscriptRanges: rangeById, __subscriptsByName: nameToSubscripts };

    if (startDate) {
      const dateVal = wholeDayCountForTime(0, timeUnit);
      if (dateVal != null) initialScope.DATE = dateVal;
    }
    const initialArrays = { ...constArrayValues };
    initialScope.__arrays = initialArrays;
    // 3G (FN-06): initial-time auxiliary pass — auxiliaries whose
    // transitive dependencies are constants only (see
    // initialEvaluation.js) are evaluated once, in topological order,
    // into the initial scope, so stock initials like
    // `Stock = desired_level` (the supply-line / equilibrium idiom) work.
    // Evaluated with no rng and no resolvers: the classification already
    // excludes stochastic and delay/INITIAL calls.
    const initialAuxNames = initialEvaluableAuxNames(model);
    if (initialAuxNames.size > 0) {
      for (const id of computeOrder) {
        const entry = computeById[id];
        if (!entry || entry.kind !== 'aux' || !initialAuxNames.has(entry.ref.name)) continue;
        const refSubs = getSubscripts(entry.ref);
        if (refSubs.length === 0) {
          const v = evaluate(entry.ast.default, initialScope, null);
          initialScope[entry.ref.name] = typeof v === 'number' ? v : 0;
        } else {
          const values = {};
          for (const element of elementsOf(refSubs)) {
            const elementScope = buildElementScope(initialScope, initialArrays, refSubs, element);
            const v = evaluate(astForElement(entry.ast, element), elementScope, null);
            const value = typeof v === 'number' ? v : 0;
            if (!Number.isFinite(value)) {
              throw new Error(`Auxiliary '${entry.ref.name}[${element}]' initial equation evaluated to ${value} — check for a division that can hit zero or a negative input to SQRT/LN.`);
            }
            values[element] = value;
          }
          initialArrays[entry.ref.name] = values;
        }
      }
    }
    for (const s of stocks) {
      const sSubs = getSubscripts(s);
      if (sSubs.length === 0) {
        const v = evaluate(stockASTs[s.id].initial.default, initialScope, null);
        const value = typeof v === 'number' ? v : 0;
        // typeof NaN is also 'number', so the check above can't catch a
        // NaN initial value on its own — same non-finite guard as
        // evaluateAuxsAndFlows, applied here too so a broken initial
        // equation fails loudly at the start of the run instead of
        // quietly seeding every downstream calculation with NaN.
        if (!Number.isFinite(value)) {
          throw new Error(`Stock '${s.name}' initial equation evaluated to ${value} — check for a division that can hit zero or a negative input to SQRT/LN.`);
        }
        stockValues[s.id] = value;
      } else {
        const out = {};
        for (const element of elementsOf(sSubs)) {
          const elementScope = buildElementScope(initialScope, initialArrays, sSubs, element);
          const ast = astForElement(stockASTs[s.id].initial, element);
          const v = evaluate(ast, elementScope, null);
          const value = typeof v === 'number' ? v : 0;
          if (!Number.isFinite(value)) {
            throw new Error(`Stock '${s.name}[${element}]' initial equation evaluated to ${value} — check for a division that can hit zero or a negative input to SQRT/LN.`);
          }
          out[element] = value;
        }
        stockValues[s.id] = out;
      }
    }
  }

  // ── Determine which variables to output ──────────────────────────────────────
  const outputSet = new Set([...stocks, ...flows, ...auxiliaries].map(v => v.id));
  const idToName = {};
  for (const s of stocks) idToName[s.id] = s.name;
  for (const f of flows) idToName[f.id] = f.name;
  for (const a of auxiliaries) idToName[a.id] = a.name;
  for (const c of constants) idToName[c.id] = c.name;

  // id → { kind, ref } lookup for collectSnapshot, so it doesn't linear-scan
  // stocks/flows/auxiliaries per output variable per recorded step.
  const outputLookup = {};
  for (const s of stocks) outputLookup[s.id] = { kind: 'stock', ref: s };
  for (const f of flows) outputLookup[f.id] = { kind: 'flow', ref: f };
  for (const a of auxiliaries) outputLookup[a.id] = { kind: 'aux', ref: a };

  // id → variable object for table-function input lookup, built once per run
  // instead of rebuilding a merged array and .find()-ing it every step.
  const variableById = {};
  for (const v of [...stocks, ...auxiliaries, ...constants, ...flows]) variableById[v.id] = v;

  // ── Output accumulator ────────────────────────────────────────────────────────
  const timeSeries = {};
  for (const id of outputSet) timeSeries[id] = [];
  const timeAxis = [];
  const warnings = [];

  // ── Helper: evaluate auxiliaries, flows, and table functions, return all
  // values ────────────────────────────────────────────────────────────────────
  // One unified pass over computeOrder (auxiliaries/flows/table functions,
  // dependency-ordered — see topologicalSort) rather than three separate
  // passes in a fixed aux→tableFunctions→flows order. That fixed order used
  // to mean a flow could never reference another flow (flows were evaluated
  // in raw declaration order, not by dependency) and an auxiliary could
  // never bare-reference a table function (table functions ran after all
  // auxiliaries) — both now just work, regardless of declaration order,
  // because computeOrder reflects the real dependency graph.
  function evaluateAuxsAndFlows(stockVals, t) {
    evalCount++;
    const scope = buildScope(stockVals, t);
    const arraysSnapshot = { ...constArrayValues };
    for (const s of stocks) if (hasSubscripts(s)) arraysSnapshot[s.name] = stockVals[s.id] || {};
    scope.__arrays = arraysSnapshot;
    const flowValues = {};
    // One element scope per (subscripts, element) for the whole pass,
    // shared by every arrayed variable on those subscripts, instead of one
    // per variable. Each arrayed variable's values are written into the
    // matching element scopes as soon as it is computed (below), so a later
    // variable sees exactly what a freshly built scope would have shown it.
    const elementScopes = new Map();
    const elementScopeFor = (refSubs, element) => {
      const key = `${refSubs.join('|')}#${element}`;
      let es = elementScopes.get(key);
      if (!es) {
        es = { scope: buildElementScope(scope, arraysSnapshot, refSubs, element), subs: refSubs, element };
        elementScopes.set(key, es);
      }
      return es.scope;
    };

    for (const id of computeOrder) {
      const entry = computeById[id];
      if (!entry) continue;
      const { kind, ref, ast, needsResolver } = entry; // ast: { default, exceptions? } — see parseWithExceptions

      if (kind === 'tableFunction') {
        // Table functions (scalar-only in this MVP — see ADR-004): no
        // equation of their own, just an interpolation of their configured
        // input variable's current value.
        const inputVar = variableById[ref.inputVariableId];
        scope[ref.name] = inputVar ? interpolateTable(ref, scope[inputVar.name] ?? 0) : 0;
        continue;
      }

      // aux or flow — same evaluation shape either way; flows additionally
      // record their value into flowValues (computeNetRates needs it).
      //
      // `resolvers` resolves DELAY1/DELAY3/SMOOTH/SMOOTH3/DELAY_FIXED and
      // INITIAL calls to their actual numeric value *from inside evalNode*,
      // so they compose correctly no matter where they sit in the equation
      // (e.g. `rate * DELAY1(...)`, `MAX(DELAY1(...), 0)`) — not just when
      // the call is the entire equation. Each call-site's own `callIndex`
      // (assigned once at parse time — see createParser in equations.js)
      // gives it a stable, distinct key across repeated evaluations (RK4's
      // k1..k4 sub-stages all re-evaluate the same AST, and IF_THEN_ELSE
      // only evaluates its taken branch, so a key derived from evaluation
      // order rather than parse-time identity could drift between calls).
      const refSubs = getSubscripts(ref);
      if (refSubs.length === 0) {
        // Skip building a resolvers object at all for the common case (no
        // delay/INITIAL call anywhere in this equation) — avoids an
        // allocation + two closures on every id, every RK4 sub-stage.
        const resolvers = !needsResolver ? null : callTrace ? {
          resolveDelay: (fnName, dArgs, callIndex) => {
            const out = getOrCreateDelay(`${kind}_${id}_${callIndex}`, fnName, dArgs);
            return traced(id, callIndex, fnName, out, dArgs, delayStates[`${kind}_${id}_${callIndex}`]);
          },
          resolveInitial: (getFresh, callIndex) => traced(id, callIndex, 'INITIAL', getOrCreateInitial(`${kind}_${id}_init_${callIndex}`, getFresh), null),
          sampleDraw: (fnName, sArgs, callIndex) => traced(id, callIndex, fnName, getOrCreateDraw(`${kind}_${id}_${callIndex}`, fnName, sArgs), sArgs),
          resolveStateful: (fnName, sfArgs, callIndex) => traced(id, callIndex, fnName, getOrCreateStateful(`${kind}_${id}_sf_${callIndex}`, fnName, sfArgs), sfArgs),
        } : {
          resolveDelay: (fnName, dArgs, callIndex) =>
            getOrCreateDelay(`${kind}_${id}_${callIndex}`, fnName, dArgs),
          resolveInitial: (getFresh, callIndex) => getOrCreateInitial(`${kind}_${id}_init_${callIndex}`, getFresh),
          sampleDraw: (fnName, sArgs, callIndex) => getOrCreateDraw(`${kind}_${id}_${callIndex}`, fnName, sArgs),
          resolveStateful: (fnName, sfArgs, callIndex) => getOrCreateStateful(`${kind}_${id}_sf_${callIndex}`, fnName, sfArgs),
        };
        const result = evaluate(ast.default, scope, rng, resolvers);
        let value = typeof result === 'number' ? result : 0;
        if (!Number.isFinite(value)) {
          throw new Error(`Variable '${ref.name}' evaluated to ${value} at TIME=${t} — check for a DELAY/SMOOTH/INITIAL call nested inside a larger expression, a division that can hit zero, or a negative input to SQRT/LN.`);
        }
        // 3C (FN-04/D7): a unidirectional (non-biflow) flow clamps at zero
        // — Stella semantics. The clamp applies to the flow's VALUE, not
        // just its stock application, so downstream equations, the
        // recorded time series, and scrub badges all see what actually
        // flowed. Warned once per flow per run.
        if (kind === 'flow' && !ref.biflow && value < 0) {
          value = 0;
          warnUniflowClamped(ref);
        }
        scope[ref.name] = value;
        if (kind === 'flow') flowValues[id] = value;
      } else {
        const values = {};
        for (const element of elementsOf(refSubs)) {
          const elementScope = elementScopeFor(refSubs, element);
          const elementAst = astForElement(ast, element);
          // Traced per element under the element's own id ("<id>::<el>",
          // as the element model of subscriptFlatten.js names it — ADR-041).
          const tid = `${id}::${element}`;
          const resolvers = !needsResolver ? null : callTrace ? {
            resolveDelay: (fnName, dArgs, callIndex) => {
              const key = `${kind}_${id}_${element}_${callIndex}`;
              return traced(tid, callIndex, fnName, getOrCreateDelay(key, fnName, dArgs), dArgs, delayStates[key]);
            },
            resolveInitial: (getFresh, callIndex) => traced(tid, callIndex, 'INITIAL', getOrCreateInitial(`${kind}_${id}_${element}_init_${callIndex}`, getFresh), null),
            sampleDraw: (fnName, sArgs, callIndex) => traced(tid, callIndex, fnName, getOrCreateDraw(`${kind}_${id}_${element}_${callIndex}`, fnName, sArgs), sArgs),
            resolveStateful: (fnName, sfArgs, callIndex) => traced(tid, callIndex, fnName, getOrCreateStateful(`${kind}_${id}_${element}_sf_${callIndex}`, fnName, sfArgs), sfArgs),
          } : {
            resolveDelay: (fnName, dArgs, callIndex) =>
              getOrCreateDelay(`${kind}_${id}_${element}_${callIndex}`, fnName, dArgs),
            resolveInitial: (getFresh, callIndex) => getOrCreateInitial(`${kind}_${id}_${element}_init_${callIndex}`, getFresh),
            sampleDraw: (fnName, sArgs, callIndex) => getOrCreateDraw(`${kind}_${id}_${element}_${callIndex}`, fnName, sArgs),
            resolveStateful: (fnName, sfArgs, callIndex) => getOrCreateStateful(`${kind}_${id}_${element}_sf_${callIndex}`, fnName, sfArgs),
          };
          const result = evaluate(elementAst, elementScope, rng, resolvers);
          let value = typeof result === 'number' ? result : 0;
          if (!Number.isFinite(value)) {
            throw new Error(`Variable '${ref.name}[${element}]' evaluated to ${value} at TIME=${t} — check for a DELAY/SMOOTH/INITIAL call nested inside a larger expression, a division that can hit zero, or a negative input to SQRT/LN.`);
          }
          // 3C (FN-04/D7): same uniflow clamp as the scalar branch, per element.
          if (kind === 'flow' && !ref.biflow && value < 0) {
            value = 0;
            warnUniflowClamped(ref);
          }
          values[element] = value;
        }
        arraysSnapshot[ref.name] = values;
        for (const es of elementScopes.values()) {
          if (subscriptsEqualOrdered(refSubs, es.subs)) es.scope[ref.name] = values[es.element] ?? 0;
        }
        if (kind === 'flow') flowValues[id] = values;
      }
    }

    return { scope, flowValues, arraysSnapshot };
  }

  // ── Helper: compute net rate for each stock ───────────────────────────────────
  function computeNetRates(flowValues) {
    const rates = {};
    for (const s of stocks) {
      const sSubs = getSubscripts(s);
      if (sSubs.length === 0) { rates[s.id] = 0; continue; }
      const zero = {};
      for (const e of elementsOf(sSubs)) zero[e] = 0;
      rates[s.id] = zero;
    }
    for (const f of flows) {
      const fSubs = getSubscripts(f);
      if (fSubs.length === 0) {
        const fv = flowValues[f.id] ?? 0;
        if (f.destStockId && typeof rates[f.destStockId] === 'number') rates[f.destStockId] += fv;
        if (f.sourceStockId && typeof rates[f.sourceStockId] === 'number') rates[f.sourceStockId] -= fv;
      } else {
        const fv = flowValues[f.id] || {};
        if (f.destStockId && rates[f.destStockId] && typeof rates[f.destStockId] === 'object') {
          for (const e of elementsOf(fSubs)) rates[f.destStockId][e] += (fv[e] ?? 0);
        }
        if (f.sourceStockId && rates[f.sourceStockId] && typeof rates[f.sourceStockId] === 'object') {
          for (const e of elementsOf(fSubs)) rates[f.sourceStockId][e] -= (fv[e] ?? 0);
        }
      }
    }
    return rates;
  }

  // ── Helper: advance a stock value by scale*rate (scalar or per-element) ───────
  function advance(stockVal, rate, scale, isArray) {
    if (!isArray) return stockVal + scale * rate;
    const out = {};
    for (const e of Object.keys(stockVal)) out[e] = stockVal[e] + scale * (rate[e] ?? 0);
    return out;
  }

  function rk4Combine(base, r1, r2, r3, r4, dt, isArray) {
    if (!isArray) return base + (dt / 6) * (r1 + 2 * r2 + 2 * r3 + r4);
    const out = {};
    for (const e of Object.keys(base)) {
      out[e] = base[e] + (dt / 6) * (r1[e] + 2 * r2[e] + 2 * r3[e] + r4[e]);
    }
    return out;
  }

  // ── Helper: apply nonNegative clamp ──────────────────────────────────────────
  function applyClamps(vals) {
    for (const s of stocks) {
      if (!s.nonNegative) continue;
      const sSubs = getSubscripts(s);
      if (sSubs.length === 0) {
        if (vals[s.id] < 0) {
          vals[s.id] = 0;
          const msg = `Stock '${s.name}' clamped at zero (nonNegative)`;
          if (!warnings.includes(msg)) warnings.push(msg);
        }
      } else {
        for (const e of elementsOf(sSubs)) {
          if (vals[s.id][e] < 0) {
            vals[s.id][e] = 0;
            const msg = `Stock '${s.name}[${e}]' clamped at zero (nonNegative)`;
            if (!warnings.includes(msg)) warnings.push(msg);
          }
        }
      }
    }
  }

  // ── Helper: collect output snapshot ──────────────────────────────────────────
  function collectSnapshot(stockVals, flowVals, auxScope, arraysSnapshot, t) {
    // 3D (FN-23): warmup is RELATIVE to the start of the run — discard the
    // first warmupPeriod time units after startTime, wherever that sits.
    if (t < startTime + warmupPeriod - dt * 0.001) return;
    timeAxis.push(t);
    for (const id of outputSet) {
      const entry = outputLookup[id];
      if (!entry) { timeSeries[id].push(0); continue; }
      const { kind, ref } = entry;
      const refHasSubs = hasSubscripts(ref);
      if (kind === 'stock') { timeSeries[id].push(refHasSubs ? { ...stockVals[ref.id] } : (stockVals[ref.id] ?? 0)); continue; }
      if (kind === 'flow') { timeSeries[id].push(refHasSubs ? { ...(flowVals[ref.id] || {}) } : (flowVals[ref.id] ?? 0)); continue; }
      timeSeries[id].push(refHasSubs ? { ...(arraysSnapshot[ref.name] || {}) } : (auxScope[ref.name] ?? 0));
    }
    if (callTrace) {
      const n = timeAxis.length;
      for (const [key, c] of Object.entries(callLatest)) {
        let tr = callTrace[key];
        if (!tr) {
          tr = callTrace[key] = { varId: c.varId, callIndex: c.callIndex, fn: c.fn, lagSteps: c.lagSteps, out: [], args: [], levels: [] };
          for (let k = 0; k < n - 1; k++) { tr.out.push(NaN); tr.args.push(null); tr.levels.push(null); }
        }
        const fresh = c.stamp === evalCount;
        tr.out.push(fresh ? c.out : NaN);
        tr.args.push(fresh ? c.args : null);
        tr.levels.push(fresh ? c.levels : null);
      }
    }
  }

  // ── Integration loop ──────────────────────────────────────────────────────────
  const wallClockStart = Date.now(); // renamed from startTime — that name is the model time axis origin now (3D/FN-23)
  const nSteps = Math.round((stopTime - startTime) / dt);
  let t = startTime; // 3D (FN-23): the TIME axis runs [startTime, stopTime]
  const progressEvery = Math.max(1, Math.floor(nSteps / 100));
  const reportProgress = typeof onProgress === 'function'
    ? step => { if (step % progressEvery === 0) onProgress(step, nSteps); }
    : null;

  // ── Stop rule ────────────────────────────────────────────────────────────────
  // Resolved once, so a typo fails the run with a clear message rather than
  // silently running to stopTime. The variable is compared at the recorded
  // state of each step (stocks before the step's integration, flows and
  // auxiliaries as computed for that step), which is the state a reader sees
  // on the step the run ends.
  const stopRule = (() => {
    if (stopWhen == null) return null;
    if (typeof stopWhen !== 'object' || Array.isArray(stopWhen)) {
      throw new Error('Stop rule: stopWhen must be an object { variableId, operator, threshold }.');
    }
    const { variableId, operator = '>=', threshold } = stopWhen;
    if (!variableId) throw new Error('Stop rule: stopWhen.variableId is required.');
    const variable = variableById[variableId];
    if (!variable) throw new Error(`Stop rule: unknown variable '${variableId}'.`);
    if (hasSubscripts(variable)) {
      throw new Error(`Stop rule: '${variable.name}' is subscripted; the stop variable must be a scalar.`);
    }
    if (typeof threshold !== 'number' || !Number.isFinite(threshold)) {
      throw new Error(`Stop rule: threshold must be a finite number (got ${threshold}).`);
    }
    const test = STOP_OPERATORS[operator];
    if (!test) {
      throw new Error(`Stop rule: unknown operator '${operator}'. Use one of ${Object.keys(STOP_OPERATORS).join(', ')}.`);
    }
    const kind = stocks.includes(variable) ? 'stock'
      : flows.includes(variable) ? 'flow'
        : auxiliaries.includes(variable) ? 'auxiliary'
          : constants.includes(variable) ? 'constant' : null;
    if (!kind) throw new Error(`Stop rule: '${variable.name}' is not a stock, flow, auxiliary or constant.`);
    return { variableId, variable: variable.name, operator, threshold, kind, ref: variable, test };
  })();

  let stopped = null;
  // True when the rule fires on this step; records `stopped` as a side effect.
  function stopReached(stockVals, flowVals, auxScope, time, step) {
    if (!stopRule || stopped) return false;
    // Warmup is a settling period, not a result — the same cut collectSnapshot
    // makes. Reaching stopTime is a completed run, not an early stop.
    if (time < startTime + warmupPeriod - dt * 0.001) return false;
    if (step >= nSteps) return false;
    const value = stopRule.kind === 'stock' ? (stockVals[stopRule.ref.id] ?? 0)
      : stopRule.kind === 'flow' ? (flowVals[stopRule.ref.id] ?? 0)
        : stopRule.kind === 'auxiliary' ? (auxScope[stopRule.ref.name] ?? 0)
          : (typeof stopRule.ref.value === 'number' ? stopRule.ref.value : NaN);
    if (!Number.isFinite(value) || !stopRule.test(value, stopRule.threshold)) return false;
    stopped = {
      variableId: stopRule.variableId,
      variable: stopRule.variable,
      operator: stopRule.operator,
      threshold: stopRule.threshold,
      value,
      time,
      step,
    };
    return true;
  }

  if (integrationMethod === 'rk4') {
    for (let step = 0; step <= nSteps; step++) {
      // 3A (CR-10): new outer step → new draws. The snapshot evaluation
      // below doubles as k1, so bumping here means k1 populates this
      // step's draw cache and k2-k4 reuse it (see getOrCreateDraw).
      drawEpoch++;
      const { scope: sc, flowValues: fv, arraysSnapshot: as0 } = evaluateAuxsAndFlows(stockValues, t);
      // 3C (D8): constrain BEFORE the snapshot so the recorded series
      // shows the applied (scaled) rates, and before computeNetRates so
      // both ends of a scaled flow see the same conserved value.
      constrainOutflowsForNonNegative(stockValues, fv, dt);
      // 3D (FN-01): record only every saveEvery-th step (integer step-index
      // modulo — see the savePer config comment), plus always the final step.
      const snapshotDue = step % saveEvery === 0 || step === nSteps;
      if (snapshotDue) collectSnapshot(stockValues, fv, sc, as0, t);
      if (stopReached(stockValues, fv, sc, t, step)) {
        // The rule can fire between saved steps: record the state it fired on,
        // or the series would end at an earlier, different state than the
        // stop time the run reports.
        if (!snapshotDue) collectSnapshot(stockValues, fv, sc, as0, t);
        break;
      }

      if (step === nSteps) break;
      if (reportProgress) reportProgress(step);

      // RK4 on stocks
      // k1 — reuse the snapshot evaluation above (same stockValues, same t)
      // instead of recomputing auxiliaries/flows a second time. This is
      // also a correctness fix, not just a perf one: recomputing separately
      // used to let the recorded snapshot and the values actually
      // integrated into the stocks come from two different evaluations —
      // for a model with NORMAL()/UNIFORM(), two different random draws.
      // Reusing the snapshot means a run now consumes ONE FEWER rng draw
      // per step than before for such models, so a stochastic RK4 run
      // recorded before this change won't reproduce bit-for-bit against a
      // fresh run with the same seed. Bump engine_version (see
      // ExecutePanel.jsx / .env's VITE_ENGINE_VERSION) whenever a change
      // here alters how many rng draws a step consumes, so recorded runs
      // stay honestly labeled even though nothing currently diffs against it.
      const r1 = computeNetRates(fv);

      // k2
      const sv2 = {};
      for (const s of stocks) sv2[s.id] = advance(stockValues[s.id], r1[s.id], dt / 2, hasSubscripts(s));
      const { flowValues: fv2 } = evaluateAuxsAndFlows(sv2, t + dt / 2);
      constrainOutflowsForNonNegative(sv2, fv2, dt); // 3C (D8): same constraint per sub-stage, against that sub-stage's own stock values
      const r2 = computeNetRates(fv2);

      // k3
      const sv3 = {};
      for (const s of stocks) sv3[s.id] = advance(stockValues[s.id], r2[s.id], dt / 2, hasSubscripts(s));
      const { flowValues: fv3 } = evaluateAuxsAndFlows(sv3, t + dt / 2);
      constrainOutflowsForNonNegative(sv3, fv3, dt); // 3C (D8): same constraint per sub-stage, against that sub-stage's own stock values
      const r3 = computeNetRates(fv3);

      // k4
      const sv4 = {};
      for (const s of stocks) sv4[s.id] = advance(stockValues[s.id], r3[s.id], dt, hasSubscripts(s));
      const { flowValues: fv4 } = evaluateAuxsAndFlows(sv4, t + dt);
      constrainOutflowsForNonNegative(sv4, fv4, dt); // 3C (D8): same constraint per sub-stage, against that sub-stage's own stock values
      const r4 = computeNetRates(fv4);

      // Update stocks
      for (const s of stocks) {
        stockValues[s.id] = rk4Combine(stockValues[s.id], r1[s.id], r2[s.id], r3[s.id], r4[s.id], dt, hasSubscripts(s));
      }
      applyClamps(stockValues);

      // Advance delay states (Euler for delays — see ADR-002)
      for (const ds of Object.values(delayStates)) ds.step(dt);
      for (const ss of Object.values(statefulStates)) ss.step(dt); // 3E: TREND/FORECAST/NPV advance with the delays

      // Accumulated rounding drifts across calendar boundaries and gives
      // refinements different save axes. Compute each time from its index.
      t = startTime + (step + 1) * dt;
    }
  } else {
    // Euler
    for (let step = 0; step <= nSteps; step++) {
      drawEpoch++; // 3A (CR-10): one evaluation per step under Euler, but the epoch keeps draw semantics uniform across methods
      const { scope: sc, flowValues: fv, arraysSnapshot: as0 } = evaluateAuxsAndFlows(stockValues, t);
      // 3C (D8): under Euler this constraint is exact — the stock lands at
      // exactly 0 instead of overshooting and being clamped after the fact.
      constrainOutflowsForNonNegative(stockValues, fv, dt);
      const snapshotDue = step % saveEvery === 0 || step === nSteps;
      if (snapshotDue) collectSnapshot(stockValues, fv, sc, as0, t); // 3D (FN-01)
      if (stopReached(stockValues, fv, sc, t, step)) {
        if (!snapshotDue) collectSnapshot(stockValues, fv, sc, as0, t);
        break;
      }

      if (step === nSteps) break;
      if (reportProgress) reportProgress(step);

      const rates = computeNetRates(fv);
      for (const s of stocks) stockValues[s.id] = advance(stockValues[s.id], rates[s.id], dt, hasSubscripts(s));
      applyClamps(stockValues);

      for (const ds of Object.values(delayStates)) ds.step(dt);
      for (const ss of Object.values(statefulStates)) ss.step(dt); // 3E: TREND/FORECAST/NPV advance with the delays

      t = startTime + (step + 1) * dt;
    }
  }

  const wallClockMs = Date.now() - wallClockStart;
  if (typeof onProgress === 'function') onProgress(nSteps, nSteps);

  // ── Final state ───────────────────────────────────────────────────────────────
  const finalState = {};
  for (const s of stocks) finalState[s.id] = hasSubscripts(s) ? { ...stockValues[s.id] } : stockValues[s.id];

  return {
    timeSeries,
    timeAxis,
    finalState,
    meta: {
      stopTime, dt, integrationMethod, seed,
      startTime, savePer: saveEvery * dt, // 3D: effective values (savePer reported post-snapping)
      warmupPeriod, stepsTotal: nSteps,
      stepsRecorded: timeAxis.length,
      // null when the run reached stopTime; otherwise why and when it ended
      // early (experimentDefaults.stopWhen).
      stopped,
      wallClockMs,
      // The imported series this run read (ADR-047): which data it ran on.
      ...(Object.keys(dataSeries).length ? (() => { const used = seriesReadByModel(model, startTime, stopTime); return used.length ? { dataSeries: used } : {}; })() : {}),
    },
    warnings,
    ...(callTrace ? { callTrace } : {}),
  };
}

// ── Lazy distributions import (avoid circular) ────────────────────────────────
let _distModule = null;
function await_import_distributions() {
  if (!_distModule) {
    // Inline mulberry32 to avoid potential circular dependency
    _distModule = {
      createPrng: (seed) => {
        let s = seed | 0;
        return () => {
          s = (s + 0x6D2B79F5) | 0;
          let t = Math.imul(s ^ (s >>> 15), 1 | s);
          t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
      },
    };
  }
  return _distModule;
}
