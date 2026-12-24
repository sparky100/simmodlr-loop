// DELAY1, DELAY3, SMOOTH, DELAY_FIXED implementations.
// Managed by a delay registry; integrated alongside stocks each step.

/**
 * createDelayRegistry(model, dt, integrationMethod) → DelayRegistry
 *
 * Scans model equations for delay function calls and initialises state for each.
 * The integrator calls registry.getOutput() and registry.step() each tick.
 */
export function createDelayRegistry(model, dt, integrationMethod) {
  const delays = new Map(); // key → DelayState
  let delayCounter = 0;

  function registerDelay(fnName, initialInput, T) {
    const key = `d${delayCounter++}`;
    const state = createDelayState(fnName, initialInput, T, dt);
    delays.set(key, state);
    return key;
  }

  // Pre-scan model to find all delay calls and assign keys
  // Keys are deterministic (scan order: flows, auxiliaries, stocks)
  const delayMap = new Map(); // (variableId, argIndex) → key — not needed; registry is per-run

  return {
    registerDelay,
    getOutput(key) {
      const s = delays.get(key);
      return s ? s.output() : 0;
    },
    step(dt) {
      for (const state of delays.values()) state.step(dt);
    },
    reset() {
      for (const state of delays.values()) state.reset();
    },
    size: () => delays.size,
  };
}

// ── Delay state factories ─────────────────────────────────────────────────────

function createDelayState(fnName, initialInput, T, dt, order) {
  switch (fnName) {
    case 'DELAY1':
    case 'SMOOTH':
      return createDelay1State(initialInput, T);
    case 'DELAY3':
    case 'SMOOTH3': // same three-stage cascade as DELAY3 — SMOOTH3 is DELAY3 under a "perception/averaging" name, same relationship as SMOOTH/DELAY1 above
      return createDelay3State(initialInput, T);
    case 'DELAY_N':
    case 'SMOOTH_N': // 3E (FN-02): arbitrary-order cascade — DELAY3 generalised to N stages
      return createDelayNState(initialInput, T, order ?? 1);
    case 'DELAY_FIXED':
      return createDelayFixedState(initialInput, T, dt);
    default:
      throw new Error(`Unknown delay function: ${fnName}`);
  }
}

// DELAY1 / SMOOTH: single first-order exponential lag
// dOutput/dt = (input - output) / T
function createDelay1State(initialInput, T) {
  if (T <= 0) throw new Error(`DELAY1: time constant T must be positive, got ${T}`);
  let level = initialInput;
  let currentInput = initialInput;
  let currentT = T;

  return {
    setInput(v) { currentInput = v; },
    // 3A (FN-03/D3): variable delay times — T used to be captured once at
    // creation, silently freezing a stock-dependent time constant (e.g.
    // average_lifespan) at its first value for the whole run. The
    // integrator now pushes the freshly-evaluated T alongside every
    // setInput, so dOutput/dt tracks it, matching Vensim/Stella.
    setDelayTime(T2) {
      if (T2 <= 0) throw new Error(`DELAY1: time constant T must be positive, got ${T2}`);
      currentT = T2;
    },
    output() { return level; },
    levels() { return [level]; },
    step(dt) {
      // Euler step on the ODE
      level += dt * (currentInput - level) / currentT;
    },
    reset() { level = initialInput; currentInput = initialInput; currentT = T; },
  };
}

// DELAY3: three cascaded DELAY1 stages, each with time constant T/3
function createDelay3State(initialInput, T) {
  if (T <= 0) throw new Error(`DELAY3: time constant T must be positive, got ${T}`);
  let t3 = T / 3;
  let l1 = initialInput;
  let l2 = initialInput;
  let l3 = initialInput;
  let currentInput = initialInput;

  return {
    setInput(v) { currentInput = v; },
    // 3A (FN-03/D3): see createDelay1State's setDelayTime comment — each
    // of the three cascaded stages tracks the live T/3.
    setDelayTime(T2) {
      if (T2 <= 0) throw new Error(`DELAY3: time constant T must be positive, got ${T2}`);
      t3 = T2 / 3;
    },
    output() { return l3; },
    levels() { return [l1, l2, l3]; },
    step(dt) {
      const newL1 = l1 + dt * (currentInput - l1) / t3;
      const newL2 = l2 + dt * (l1 - l2) / t3;
      const newL3 = l3 + dt * (l2 - l3) / t3;
      l1 = newL1; l2 = newL2; l3 = newL3;
    },
    reset() { l1 = l2 = l3 = initialInput; currentInput = initialInput; t3 = T / 3; },
  };
}

// 3E (FN-02): DELAY_N/SMOOTH_N — createDelay3State generalised to an
// N-stage cascade, each stage a first-order lag with time constant T/N.
// N is fixed at creation (the integrator validates it's a constant); T
// tracks live via setDelayTime like the other exponential delays.
function createDelayNState(initialInput, T, order) {
  if (T <= 0) throw new Error(`DELAY_N: time constant T must be positive, got ${T}`);
  const n = Math.max(1, Math.round(order));
  let tn = T / n;
  let levels = new Array(n).fill(initialInput);
  let currentInput = initialInput;

  return {
    setInput(v) { currentInput = v; },
    setDelayTime(T2) {
      if (T2 <= 0) throw new Error(`DELAY_N: time constant T must be positive, got ${T2}`);
      tn = T2 / n;
    },
    output() { return levels[n - 1]; },
    levels() { return levels.slice(); },
    step(dt) {
      const next = new Array(n);
      for (let i = 0; i < n; i++) {
        const upstream = i === 0 ? currentInput : levels[i - 1];
        next[i] = levels[i] + dt * (upstream - levels[i]) / tn;
      }
      levels = next;
    },
    reset() { levels = new Array(n).fill(initialInput); currentInput = initialInput; tn = T / n; },
  };
}

// ── Stateful non-delay builtins (3E, FN-02) ──────────────────────────────────
// TREND/FORECAST/NPV/SAMPLE_IF_TRUE — per-call-site state like delays,
// advanced by Euler once per outer step alongside them (same ADR-002
// trade-off). Each factory returns { evaluate(args, epoch) -> number,
// step(dt) } — evaluate is called on every equation evaluation (RK4
// sub-stages included) with the freshly-evaluated arguments; step advances
// internal state once per outer step.

// TREND(input, avgTime, [initialTrend=0]): fractional growth rate of input,
// estimated against an exponential average of input. Vensim semantics:
// the internal average initialises to input/(1 + initialTrend*avgTime) so
// the reported trend starts at initialTrend.
export function createTrendState(input0, avgTime0, initialTrend = 0) {
  if (avgTime0 <= 0) throw new Error(`TREND: averaging time must be positive, got ${avgTime0}`);
  let avg = input0 / (1 + initialTrend * avgTime0);
  let currentInput = input0;
  let currentT = avgTime0;
  let stepInput = input0; // value at the START of the outer step — what step() integrates
  let stepT = avgTime0;
  let lastEpoch = -1;
  return {
    evaluate(args, epoch) {
      currentInput = args[0] ?? 0;
      if ((args[1] ?? avgTime0) > 0) currentT = args[1] ?? avgTime0;
      if (epoch !== lastEpoch) { lastEpoch = epoch; stepInput = currentInput; stepT = currentT; }
      if (avg === 0 || currentT === 0) return 0; // no baseline yet — trend undefined, report 0
      return (currentInput - avg) / (avg * currentT);
    },
    step(dt) { avg += dt * (stepInput - avg) / stepT; },
  };
}

// FORECAST(input, avgTime, horizon): input extrapolated `horizon` time
// units ahead along its TREND (initial trend 0).
export function createForecastState(input0, avgTime0) {
  if (avgTime0 <= 0) throw new Error(`FORECAST: averaging time must be positive, got ${avgTime0}`);
  let avg = input0;
  let currentInput = input0;
  let currentT = avgTime0;
  let stepInput = input0;
  let stepT = avgTime0;
  let lastEpoch = -1;
  return {
    evaluate(args, epoch) {
      currentInput = args[0] ?? 0;
      if ((args[1] ?? avgTime0) > 0) currentT = args[1] ?? avgTime0;
      if (epoch !== lastEpoch) { lastEpoch = epoch; stepInput = currentInput; stepT = currentT; }
      const horizon = args[2] ?? 0;
      const trend = (avg === 0 || currentT === 0) ? 0 : (currentInput - avg) / (avg * currentT);
      return currentInput * (1 + trend * horizon);
    },
    step(dt) { avg += dt * (stepInput - avg) / stepT; },
  };
}

// NPV(stream, rate): running net present value of `stream` discounted at
// `rate` (per time unit), accumulated from the start of the run. Returns
// the value accumulated BEFORE the current step (0 at start), matching
// Vensim's stock-like NPV.
export function createNpvState() {
  let acc = 0;
  let df = 1;
  let currentStream = 0;
  let currentRate = 0;
  let stepStream = 0;
  let stepRate = 0;
  let lastEpoch = -1;
  return {
    evaluate(args, epoch) {
      currentStream = args[0] ?? 0;
      currentRate = args[1] ?? 0;
      if (epoch !== lastEpoch) { lastEpoch = epoch; stepStream = currentStream; stepRate = currentRate; }
      return acc;
    },
    step(dt) {
      acc += stepStream * df * dt;
      df /= (1 + stepRate * dt);
    },
  };
}

// SAMPLE_IF_TRUE(condition, input, [initial]): holds its value; whenever
// the condition is nonzero, resamples to the current input. The update
// commits once per OUTER step (on that step's first evaluation, identified
// by the epoch counter), so RK4's k2-k4 sub-stages see a stable value and
// the recorded trajectory matches the Vensim definition
// y(t) = cond(t) ? input(t) : y(t-dt).
export function createSampleIfTrueState(cond0, input0, initial) {
  let held = initial !== undefined ? initial : (cond0 !== 0 ? input0 : 0);
  let lastEpoch = null;
  return {
    evaluate(args, epoch) {
      if (epoch !== lastEpoch) {
        lastEpoch = epoch;
        if ((args[0] ?? 0) !== 0) held = args[1] ?? 0;
      }
      return held;
    },
    step() { /* epoch-driven — nothing to advance */ },
  };
}

// Hold the initial value for the starting key, then capture at the first outer
// step with a different key. RK4 sub-stages cannot consume a key change.
export function createSampleOnChangeState(key0, input0, initial) {
  let previousKey = key0;
  let held = initial ?? input0;
  let lastEpoch = null;
  return {
    evaluate(args, epoch) {
      if (epoch !== lastEpoch) {
        lastEpoch = epoch;
        if (args[0] !== previousKey) {
          previousKey = args[0];
          held = args[1];
        }
      }
      return held;
    },
    step() { /* epoch-driven */ },
  };
}

export function createStatefulState(fnName, args) {
  switch (fnName) {
    case 'TREND': return createTrendState(args[0] ?? 0, args[1] ?? 1, args[2] ?? 0);
    case 'FORECAST': return createForecastState(args[0] ?? 0, args[1] ?? 1);
    case 'NPV': return createNpvState();
    case 'SAMPLE_IF_TRUE': return createSampleIfTrueState(args[0] ?? 0, args[1] ?? 0, args[2]);
    case 'SAMPLE_ON_CHANGE': return createSampleOnChangeState(args[0] ?? 0, args[1] ?? 0, args[2]);
    default: throw new Error(`Unknown stateful function: ${fnName}`);
  }
}

// DELAY_FIXED: pure pipeline (conveyor) delay
// Output emerges exactly T time units after input entered
function createDelayFixedState(initialInput, T, dt) {
  if (T <= 0) throw new Error(`DELAY_FIXED: delay time T must be positive, got ${T}`);
  const bufLen = Math.max(1, Math.round(T / dt));
  const actualDelay = bufLen * dt;
  if (Math.abs(actualDelay - T) > dt * 0.01) {
    // T/dt is not an integer — warn (non-blocking)
    // console.warn(`DELAY_FIXED: T=${T} is not an exact multiple of DT=${dt}; using ${bufLen} slots (delay=${actualDelay})`);
  }
  const buf = new Array(bufLen).fill(initialInput);
  let head = 0;
  let currentInput = initialInput;

  return {
    setInput(v) { currentInput = v; },
    // 3A (FN-03): deliberately NO setDelayTime here — a pipeline delay's
    // buffer length is physically fixed at creation (T/dt slots), so a
    // time-varying T can't be honoured the way the exponential delays now
    // do. The integrator detects the absence of setDelayTime, compares
    // the live T against this captured value, and pushes a run warning
    // the first time it drifts, instead of silently ignoring it.
    capturedDelayTime: T,
    // Steps between an input going in and coming out (loop analysis reads it).
    lagSteps: bufLen,
    output() { return buf[head]; },
    step(_dt) {
      buf[head] = currentInput;
      head = (head + 1) % bufLen;
    },
    reset() { buf.fill(initialInput); head = 0; currentInput = initialInput; },
  };
}

// ── Convenience: create a single named delay ──────────────────────────────────
export function createDelay(fnName, initialInput, T, dt, order) {
  return createDelayState(fnName, initialInput, T, dt, order);
}
