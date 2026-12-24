// Recursive-descent equation parser and evaluator.
// NO eval(), NO new Function() — ever.
// One parser for both validation (validateModel) and evaluation (integrator).
//
// Exports:
//   parseEquation(expression, variableNames) → { ok: true, ast } | { ok: false, error }
//   evaluateEquation(ast, scope, rng, resolvers) → number
//   getReferencedVariables(ast) → Set<string>
//   getComputeDependencies(ast) → Set<string>
//   getDelayTimeConstants(ast) → number[]

import { interpolateTable } from './tableInterpolation.js';
import { evaluateData } from './dataSeries.js';
import { subscriptsEqualOrdered } from './subscriptUtils.js';
// 3E: distributions.js is a leaf module (imports nothing) — static import
// is cycle-safe. NORMAL/UNIFORM keep their historical inline copies below;
// the 3E samplers import directly rather than adding two more copies.
import { sampleTriangular, sampleExponential, samplePoisson, sampleLognormal } from './distributions.js';

// ── Token types ───────────────────────────────────────────────────────────────
const TT = {
  NUM: 'NUM', IDENT: 'IDENT', COMPARE: 'COMPARE',
  PLUS: '+', MINUS: '-', STAR: '*', SLASH: '/', CARET: '^',
  LPAREN: '(', RPAREN: ')', COMMA: ',',
  LBRACKET: '[', RBRACKET: ']', BANG: '!', EOF: 'EOF',
};

// ── Plain-language error text (R29) ─────────────────────────────────────────
// Every parse-time error used to surface the tokenizer's internal type
// constants verbatim (e.g. "Expected ')' but got 'EOF'", "Unexpected token
// 'IDENT'") straight into EquationEditor.jsx's error display — decipherable
// to whoever wrote the parser, not to a first-time user who just left off a
// closing paren. These two helpers turn a token TYPE (what the parser
// wanted) and a token INSTANCE (what it actually found) into a phrase, so
// every throw site below can build a message a non-programmer can act on.
const TOKEN_TYPE_LABEL = {
  [TT.NUM]: 'a number', [TT.IDENT]: 'a name',
  [TT.PLUS]: "'+'", [TT.MINUS]: "'-'", [TT.STAR]: "'*'", [TT.SLASH]: "'/'", [TT.CARET]: "'^'",
  [TT.LPAREN]: "an opening '('", [TT.RPAREN]: "a closing ')'", [TT.COMMA]: "','",
  [TT.LBRACKET]: "'['", [TT.RBRACKET]: "']'", [TT.BANG]: "'!'", [TT.EOF]: 'the end of the equation',
};
function describeExpected(type) { return TOKEN_TYPE_LABEL[type] || `'${type}'`; }
function describeFound(t) {
  if (t.type === TT.EOF) return 'nothing — the equation ends here';
  if (t.type === TT.NUM) return `the number ${t.value}`;
  return `'${t.value}'`;
}

// ── Tokeniser ─────────────────────────────────────────────────────────────────
// Every token also carries start/end source-text offsets (the EOF sentinel
// excepted) -- unused by the parser/evaluator themselves, but what makes
// findIdentifierSpans/renameIdentifierInEquation below possible: they need
// to splice exact character ranges back into the original text rather than
// reconstructing it from token values (which would normalize away spacing,
// quoting style, etc. on parts of the equation nobody asked to change).
function tokenise(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (' \t\r\n'.includes(c)) { i++; continue; }

    const start = i;

    if ((c >= '0' && c <= '9') || c === '.') {
      let s = '';
      while (i < src.length && ((src[i] >= '0' && src[i] <= '9') || src[i] === '.')) s += src[i++];
      // 3A (CR-05): '1.2.3' used to slip through here — parseFloat('1.2.3')
      // returns 1.2, so the isNaN check passed and the typo silently became
      // a different number in a running model.
      if (s.split('.').length > 2) throw new Error(`'${s}' isn't a valid number — it has more than one decimal point.`);
      // 3A (CR-05): scientific notation (1e5, 1.2e-7, 3E+4). The e/E is
      // consumed only when digits actually follow (after an optional sign),
      // so an identifier that happens to start right after a number (never
      // valid syntax anyway — there's no implicit multiplication) can't be
      // swallowed by accident.
      if (i < src.length && (src[i] === 'e' || src[i] === 'E')) {
        let j = i + 1;
        if (j < src.length && (src[j] === '+' || src[j] === '-')) j++;
        if (j < src.length && src[j] >= '0' && src[j] <= '9') {
          while (j < src.length && src[j] >= '0' && src[j] <= '9') j++;
          s += src.slice(i, j);
          i = j;
        }
      }
      const v = parseFloat(s);
      if (isNaN(v)) throw new Error(`'${s}' isn't a valid number.`);
      tokens.push({ type: TT.NUM, value: v, start, end: i });
      continue;
    }

    // Quoted identifier — the Vensim convention for a variable name that
    // isn't a valid bare identifier (contains spaces, starts with a digit,
    // etc.). Model authoring intentionally allows human-readable names like
    // "Growth Rate"; the bare-identifier branch below can't tokenise a space
    // mid-name, so this is the only way to reference one in an equation.
    if (c === '"') {
      let s = '';
      i++; // consume opening quote
      while (i < src.length && src[i] !== '"') s += src[i++];
      if (i >= src.length) throw new Error(`The quoted name "${s}" is missing its closing quote (").`);
      i++; // consume closing quote
      tokens.push({ type: TT.IDENT, value: s, start, end: i });
      continue;
    }

    if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c === '_') {
      let s = '';
      while (i < src.length && (
        (src[i] >= 'A' && src[i] <= 'Z') || (src[i] >= 'a' && src[i] <= 'z') ||
        (src[i] >= '0' && src[i] <= '9') || src[i] === '_'
      )) s += src[i++];
      tokens.push({ type: TT.IDENT, value: s, start, end: i });
      continue;
    }

    if ('+-*/^(),[]!'.includes(c)) {
      tokens.push({ type: c, value: c, start, end: i + 1 });
      i++;
      continue;
    }

    if (c === '<' || c === '>' || c === '=') {
      let s = c;
      i++;
      if (c === '<' && src[i] === '=') { s = '<='; i++; }
      else if (c === '<' && src[i] === '>') { s = '<>'; i++; }
      else if (c === '>' && src[i] === '=') { s = '>='; i++; }
      tokens.push({ type: TT.COMPARE, value: s, start, end: i });
      continue;
    }

    throw new Error(`'${c}' isn't allowed here (position ${i + 1}). Equations can only use letters, numbers, quoted names, and + - * / ^ ( ) , [ ] ! < > =.`);
  }
  tokens.push({ type: TT.EOF, value: '', start: i, end: i });
  return tokens;
}

// ── Built-in functions ────────────────────────────────────────────────────────
// Single source of truth for both the parser's function whitelist and the
// equation editor's insertable function picker — signature/description/
// category/plainName/example/whenToUse/vsRelated here are UI-facing text,
// but the name list itself must stay authoritative for what the grammar
// actually accepts.
export const FUNCTION_CATALOG = [
  { name: 'MAX', signature: 'MAX(a, b)', description: 'Larger of two values',
    category: 'logic', plainName: 'Maximum',
    example: 'MAX(Production, Minimum_Output)',
    whenToUse: 'Use to enforce a floor — the result never drops below the second value.' },
  { name: 'MIN', signature: 'MIN(a, b)', description: 'Smaller of two values',
    category: 'logic', plainName: 'Minimum',
    example: 'MIN(Inventory, Capacity)',
    whenToUse: 'Use to enforce a ceiling — the result never exceeds the second value.' },
  { name: 'ABS', signature: 'ABS(x)', description: 'Absolute value',
    category: 'logic', plainName: 'Absolute value',
    example: 'ABS(Desired_Inventory - Inventory)',
    whenToUse: 'Use when you only care about the size of a gap, not its direction.' },
  { name: 'IF_THEN_ELSE', signature: 'IF_THEN_ELSE(cond, a, b)', description: 'a if cond is nonzero, else b',
    category: 'logic', plainName: 'Conditional (if/then/else)',
    example: 'IF_THEN_ELSE(Temperature > Setpoint, 0, Heater_Power)',
    whenToUse: 'Use for a hard switch between two formulas based on a condition. Only the branch actually taken is evaluated, so it doubles as a division-by-zero guard, e.g. IF_THEN_ELSE(denominator = 0, 0, numerator / denominator) — the other branch never runs, even if it would otherwise error.' },
  { name: 'STEP', signature: 'STEP(height, time)', description: 'Step from 0 to height at the given time',
    category: 'test-inputs', plainName: 'Step input',
    example: 'STEP(100, 10)',
    whenToUse: 'Use to simulate a sudden, permanent change at a known moment — e.g. a policy taking effect.' },
  { name: 'RAMP', signature: 'RAMP(slope, start, [end])', description: 'Linear ramp from start, holding its value after end',
    category: 'test-inputs', plainName: 'Ramp input',
    example: 'RAMP(5, 0, 20)',
    whenToUse: 'Use to simulate a gradual, linear change over a known window — e.g. a phased rollout. The value rises from start and holds its final value after end; omit end to keep rising indefinitely.' },
  { name: 'PULSE', signature: 'PULSE(height, start, width)', description: 'Pulse of the given height and width',
    category: 'test-inputs', plainName: 'Pulse input',
    example: 'PULSE(50, 5, 1)',
    whenToUse: 'Use to simulate a brief, temporary shock — e.g. a one-time promotion or shortage.' },
  { name: 'NORMAL', signature: 'NORMAL(mean, stddev)', description: 'Random draw from a normal distribution',
    category: 'randomness', plainName: 'Normal (bell-curve) random draw',
    example: 'NORMAL(100, 15)',
    whenToUse: 'Use when noise clusters around a typical value — most real-world variation.' },
  { name: 'UNIFORM', signature: 'UNIFORM(min, max)', description: 'Random draw from a uniform distribution',
    category: 'randomness', plainName: 'Uniform random draw',
    example: 'UNIFORM(0, 10)',
    whenToUse: 'Use when any value in a range is equally likely, with no typical/central value.' },
  { name: 'TRIANGULAR', signature: 'TRIANGULAR(min, mode, max)', description: 'Random draw from a triangular distribution',
    category: 'randomness', plainName: 'Triangular (min/likely/max) random draw',
    example: 'TRIANGULAR(5, 8, 15)',
    whenToUse: 'Use for judgmental ranges — "at least 5, most likely 8, at most 15". Without stochastic terms enabled, returns the most-likely value.' },
  { name: 'EXPONENTIAL', signature: 'EXPONENTIAL(mean)', description: 'Random draw from an exponential distribution with the given mean',
    category: 'randomness', plainName: 'Exponential random draw',
    example: 'EXPONENTIAL(4)',
    whenToUse: 'Use for waiting times between independent random events (failures, arrivals). Without stochastic terms enabled, returns the mean.' },
  { name: 'POISSON', signature: 'POISSON(mean)', description: 'Random integer draw from a Poisson distribution with the given mean',
    category: 'randomness', plainName: 'Poisson (event-count) random draw',
    example: 'POISSON(3)',
    whenToUse: 'Use for counts of independent events per period (orders, defects, arrivals). Without stochastic terms enabled, returns the mean.' },
  { name: 'LOGNORMAL', signature: 'LOGNORMAL(mu, sigma)', description: 'Random draw from a lognormal distribution (mu/sigma are log-space parameters; median is e^mu)',
    category: 'randomness', plainName: 'Lognormal random draw',
    example: 'LOGNORMAL(0, 0.5)',
    whenToUse: 'Use for positive, right-skewed quantities (task durations, incomes, sizes). Without stochastic terms enabled, returns the median e^mu.' },
  { name: 'PINK_NOISE', signature: 'PINK_NOISE(mean, stddev, correlationTime)', description: 'Correlated (pink) noise: normal noise smoothed over the correlation time, with the given mean and standard deviation whatever DT is',
    category: 'randomness', plainName: 'Pink (correlated) noise',
    example: 'PINK_NOISE(100, 10, 4)',
    whenToUse: 'Use for random variation that persists — demand, weather, prices — rather than jumping independently every DT. Values a correlation time apart are about 37% correlated. Starts at the mean; without stochastic terms enabled, stays at the mean.' },
  { name: 'DELAY1', signature: 'DELAY1(input, delayTime, [initial])', description: 'First-order exponential delay',
    category: 'delays', plainName: 'Simple exponential delay',
    example: 'DELAY1(Orders, 4)',
    vsRelated: 'vs DELAY3: DELAY1 responds faster to changes but has a less realistic "S-shaped" ramp-up. vs SMOOTH: identical math — use DELAY1 to describe a lag in material/information flow, SMOOTH to describe averaging out noise (same formula, different intent). Starts at the input\'s own value at t=0 (equilibrium), not 0 — drive it with a STEP/RAMP input if you want to see a startup transient.' },
  { name: 'DELAY3', signature: 'DELAY3(input, delayTime, [initial])', description: 'Third-order exponential delay',
    category: 'delays', plainName: 'Smoothed (3-stage) exponential delay',
    example: 'DELAY3(Orders, 4)',
    vsRelated: 'vs DELAY1: more realistic S-shaped response for something that takes multiple stages (e.g. hiring → training → productive) — same total delay time, smoother ramp-up. Starts at the input\'s own value at t=0 (equilibrium), not 0.' },
  { name: 'SMOOTH', signature: 'SMOOTH(input, smoothTime, [initial])', description: 'Exponential smoothing (first-order)',
    category: 'delays', plainName: 'Exponential smoothing',
    example: 'SMOOTH(Perceived_Demand, 3)',
    vsRelated: 'Mathematically identical to DELAY1 — use SMOOTH when modeling perception/averaging (e.g. "perceived demand"), DELAY1 when modeling a physical/informational lag. Starts at the input\'s own value at t=0 (equilibrium), not 0.' },
  { name: 'DELAY_FIXED', signature: 'DELAY_FIXED(input, delayTime, initial)', description: 'Fixed-length (pipeline) delay',
    category: 'delays', plainName: 'Fixed (pipeline) delay',
    example: 'DELAY_FIXED(Shipments_Sent, 2, 0)',
    vsRelated: 'vs DELAY1/DELAY3: those spread input over a range of past times (exponential); DELAY_FIXED reproduces the input exactly N time units later with no spreading — use for things that always take exactly that long, like a fixed shipping time. Omit `initial` to start the pipeline filled with the input\'s own value at t=0; pass it explicitly to start empty (0) or at any other value.' },
  { name: 'LOOKUP', signature: 'LOOKUP(tableName, x)', description: 'Look up x in a table function by name',
    category: 'lookup', plainName: 'Table lookup',
    example: 'LOOKUP(Price_Sensitivity_Table, Price)',
    whenToUse: 'Use when a relationship is easier to sketch as a curve than write as a formula — pairs with a Table Function you\'ve defined.' },
  { name: 'DATA', signature: 'DATA(series, [fallback])', description: 'Read an imported data series at the current time',
    category: 'lookup', plainName: 'Imported data series',
    example: 'DATA(cap_unit_rate)',
    whenToUse: 'Use to drive the model from real numbers kept in an evidence record (imported from Excel or CSV) so the number is entered once, with its source. Outside the data it uses the optional second argument (the model\'s own formula), else holds the nearest value. It adds no feedback loop: data is an input from outside the model.' },
  // ── Phase 1 additions (math functions & SD idioms) ──────────────────────
  { name: 'SQRT', signature: 'SQRT(x)', description: 'Square root',
    category: 'math', plainName: 'Square root',
    example: 'SQRT(Area)',
    whenToUse: 'Use for genuinely square-root relationships (e.g. some diffusion/gravity-model forms). Negative input gives NaN, same as JavaScript\'s Math.sqrt.' },
  { name: 'EXP', signature: 'EXP(x)', description: 'e raised to the power x',
    category: 'math', plainName: 'Exponential',
    example: 'EXP(-Decay_Rate * TIME)',
    whenToUse: 'Use for continuous exponential growth/decay written directly rather than through a stock-and-flow structure.' },
  { name: 'LN', signature: 'LN(x)', description: 'Natural logarithm (base e)',
    category: 'math', plainName: 'Natural log',
    example: 'LN(Ratio)',
    vsRelated: 'vs LOG: LN is base-e (the usual choice for growth-rate/elasticity math); LOG is base-10.' },
  { name: 'LOG', signature: 'LOG(x)', description: 'Base-10 logarithm',
    category: 'math', plainName: 'Log (base 10)',
    example: 'LOG(Magnitude)',
    vsRelated: 'vs LN: LOG is base-10 (orders-of-magnitude comparisons); LN is base-e.' },
  { name: 'SIN', signature: 'SIN(x)', description: 'Sine (x in radians)',
    category: 'math', plainName: 'Sine',
    example: 'SIN(2 * 3.14159 * TIME / Period)',
    whenToUse: 'Use to model a smooth, repeating cycle — e.g. seasonality.' },
  { name: 'COS', signature: 'COS(x)', description: 'Cosine (x in radians)',
    category: 'math', plainName: 'Cosine',
    example: 'COS(2 * 3.14159 * TIME / Period)',
    whenToUse: 'Same use as SIN, just offset a quarter-cycle — pick whichever starting phase matches your data.' },
  { name: 'TAN', signature: 'TAN(x)', description: 'Tangent (x in radians)',
    category: 'math', plainName: 'Tangent',
    example: 'TAN(Angle)',
    whenToUse: 'Rare in SD models outside genuine geometry/angle calculations — SIN/COS cover almost every cyclical-behavior use case.' },
  { name: 'ARCSIN', signature: 'ARCSIN(x)', description: 'Inverse sine, in radians',
    category: 'math', plainName: 'Inverse sine',
    example: 'ARCSIN(Ratio)',
    whenToUse: 'Rare in SD models; mainly here so Stella and Vensim models that use it import unchanged.' },
  { name: 'ARCCOS', signature: 'ARCCOS(x)', description: 'Inverse cosine, in radians',
    category: 'math', plainName: 'Inverse cosine',
    example: 'ARCCOS(Ratio)',
    whenToUse: 'Rare in SD models; mainly here so Stella and Vensim models that use it import unchanged.' },
  { name: 'ARCTAN', signature: 'ARCTAN(x)', description: 'Inverse tangent, in radians',
    category: 'math', plainName: 'Inverse tangent',
    example: 'ARCTAN(Slope)',
    whenToUse: 'Rare in SD models; mainly here so Stella and Vensim models that use it import unchanged.' },
  { name: 'FLOOR', signature: 'FLOOR(x)', description: 'Largest whole number not greater than x',
    category: 'math', plainName: 'Round down',
    example: 'FLOOR(TIME / 12)',
    whenToUse: 'Use to count whole periods elapsed. Unlike INTEGER, which truncates toward zero, FLOOR(-1.5) is -2. This is what XMILE and Stella call INT.' },
  { name: 'MODULO', signature: 'MODULO(a, b)', description: 'Remainder of a divided by b',
    category: 'math', plainName: 'Remainder (modulo)',
    example: 'MODULO(TIME, 7)',
    whenToUse: 'Use to detect a recurring point in a cycle — e.g. "every 7th time unit" for a weekly pattern.' },
  { name: 'ROUND', signature: 'ROUND(x)', description: 'Round to the nearest whole number',
    category: 'math', plainName: 'Round',
    example: 'ROUND(Headcount)',
    vsRelated: 'vs INTEGER: ROUND rounds to the nearest whole number (2.5 → 3); INTEGER truncates toward zero (2.9 → 2).' },
  { name: 'INTEGER', signature: 'INTEGER(x)', description: 'Truncate toward zero',
    category: 'math', plainName: 'Truncate to whole number',
    example: 'INTEGER(Batches_Available)',
    vsRelated: 'vs ROUND: INTEGER truncates toward zero (2.9 → 2, -2.9 → -2); ROUND rounds to nearest (2.9 → 3).' },
  { name: 'XIDZ', signature: 'XIDZ(numerator, denominator, ifZero)', description: 'numerator / denominator, or ifZero when denominator is 0',
    category: 'math', plainName: 'Safe division (with a fallback)',
    example: 'XIDZ(Orders, Capacity, 0)',
    vsRelated: 'vs ZIDZ: XIDZ lets you pick the fallback value; ZIDZ always falls back to 0 (XIDZ(a, b, 0) and ZIDZ(a, b) are equivalent). Use either instead of a bare \'/\' whenever the denominator could plausibly be 0 — a bare division throws and stops the run.' },
  { name: 'ZIDZ', signature: 'ZIDZ(numerator, denominator)', description: 'numerator / denominator, or 0 when denominator is 0',
    category: 'math', plainName: 'Safe division (fallback 0)',
    example: 'ZIDZ(Filled_Orders, Total_Orders)',
    vsRelated: 'vs XIDZ: ZIDZ always falls back to 0; XIDZ lets you choose the fallback. Use either instead of a bare \'/\' whenever the denominator could plausibly be 0.' },
  { name: 'INITIAL', signature: 'INITIAL(x)', description: 'The value of x at time 0, held constant for the whole run',
    category: 'delays', plainName: 'Capture starting value',
    example: 'INITIAL(Population)',
    whenToUse: 'Use to "freeze" a baseline at the start of the run even though the thing you\'re measuring keeps changing — e.g. comparing current headcount against the headcount you started with.' },
  { name: 'SMOOTH3', signature: 'SMOOTH3(input, smoothTime, [initial])', description: 'Exponential smoothing (third-order)',
    category: 'delays', plainName: 'Smoothed (3-stage) exponential smoothing',
    example: 'SMOOTH3(Perceived_Demand, 3)',
    vsRelated: 'Mathematically identical to DELAY3 — use SMOOTH3 when modeling perception/averaging that ramps up smoothly, DELAY3 when modeling a physical/informational lag with the same S-shaped response. vs SMOOTH: SMOOTH3 has a more realistic gradual ramp-up; same total smoothing time either way.' },
  { name: 'DELAY_N', signature: 'DELAY_N(input, delayTime, order)', description: 'Exponential delay of arbitrary order — DELAY3 generalised to N cascaded stages',
    category: 'delays', plainName: 'Nth-order exponential delay',
    example: 'DELAY_N(Orders, 6, 8)',
    whenToUse: 'Use when the delay response should be sharper (higher order — closer to a fixed pipeline) or softer (lower order) than DELAY3. Order must be a constant. Optional 4th argument sets the initial output.',
    vsRelated: 'DELAY_N(x, T, 1) = DELAY1; DELAY_N(x, T, 3) = DELAY3; very high orders approach DELAY_FIXED.' },
  { name: 'SMOOTH_N', signature: 'SMOOTH_N(input, smoothTime, order)', description: 'Exponential smoothing of arbitrary order',
    category: 'delays', plainName: 'Nth-order exponential smoothing',
    example: 'SMOOTH_N(Perceived_Demand, 4, 5)',
    vsRelated: 'Same mathematics as DELAY_N under a perception/averaging name — the SMOOTH/DELAY1 relationship at any order.' },
  { name: 'TREND', signature: 'TREND(input, avgTime, initialTrend)', description: 'Fractional growth rate of input, estimated against an exponential average',
    category: 'delays', plainName: 'Perceived growth rate',
    example: 'TREND(Sales, 12, 0)',
    whenToUse: 'Use for expectation formation — how fast decision-makers perceive a quantity to be growing (per time unit), smoothed over avgTime. A steadily-growing input reports its growth rate; a flat input reports 0.' },
  { name: 'FORECAST', signature: 'FORECAST(input, avgTime, horizon)', description: 'Input extrapolated `horizon` time units ahead along its perceived trend',
    category: 'delays', plainName: 'Trend extrapolation forecast',
    example: 'FORECAST(Demand, 12, 6)',
    vsRelated: 'FORECAST(x, T, h) = x * (1 + TREND(x, T, 0) * h) sharing one internal average — the standard Vensim pairing.' },
  { name: 'NPV', signature: 'NPV(stream, rate)', description: 'Running net present value of a stream, discounted at the given rate per time unit',
    category: 'delays', plainName: 'Net present value accumulator',
    example: 'NPV(Net_Cash_Flow, 0.08)',
    whenToUse: 'Use to accumulate a discounted stream from the start of the run — the value at any time is the NPV of the stream up to that time.' },
  { name: 'SAMPLE_IF_TRUE', signature: 'SAMPLE_IF_TRUE(condition, input, initial)', description: 'Holds its value, resampling to the current input whenever the condition is nonzero',
    category: 'delays', plainName: 'Conditional sample-and-hold',
    example: 'SAMPLE_IF_TRUE(Order_Placed > 0, Price, 100)',
    whenToUse: 'Samples at every step while the condition is true. Use SAMPLE_ON_CHANGE for a single fixing when a calendar period changes.' },
  { name: 'SAMPLE_ON_CHANGE', signature: 'SAMPLE_ON_CHANGE(key, input, initial)', description: 'Holds the initial value until the key changes, then samples the input once per key change at an integration step',
    category: 'delays', plainName: 'Sample when a period changes',
    example: 'SAMPLE_ON_CHANGE(INTEGER(TIME * 4), Price, 100)',
    whenToUse: 'Use an integer period key for quarterly or annual fixing. Captures at the first integration step with a new key, holds between changes, and keeps the initial value during the starting period. If initial is omitted, starts at the input. Choose DT small enough to resolve every event.' },
  { name: 'SUM', signature: 'SUM(variable) or SUM(variable[Dimension!])', description: "Total of a subscripted variable's elements, or of one dimension",
    category: 'arrays', plainName: 'Total across elements',
    example: 'SUM(population) or SUM(price[Region!])',
    whenToUse: 'Use SUM(variable) to total every element — total population across all regions. Use SUM(variable[Region!]) to reduce one dimension and leave the others live: on a Product-only equation, SUM(price[Region!]) is both regions for that product.' },
  { name: 'MEAN', signature: 'MEAN(variable) or MEAN(variable[Dimension!])', description: "Average of a subscripted variable's elements, or of one dimension",
    category: 'arrays', plainName: 'Average across elements',
    example: 'MEAN(regional_price) or MEAN(price[Region!])' },
  { name: 'VMAX', signature: 'VMAX(variable) or VMAX(variable[Dimension!])', description: "Largest of a subscripted variable's elements, or of one dimension",
    category: 'arrays', plainName: 'Largest element',
    example: 'VMAX(inventory_by_site)',
    vsRelated: 'vs MAX: MAX compares two scalar values; VMAX scans every element of one subscripted variable.' },
  { name: 'VMIN', signature: 'VMIN(variable) or VMIN(variable[Dimension!])', description: "Smallest of a subscripted variable's elements, or of one dimension",
    category: 'arrays', plainName: 'Smallest element',
    example: 'VMIN(inventory_by_site)',
    vsRelated: 'vs MIN: MIN compares two scalar values; VMIN scans every element of one subscripted variable.' },
  { name: 'PULSE_TRAIN', signature: 'PULSE_TRAIN(height, start, width, interval)', description: 'Repeating pulse of the given height and width, every interval',
    category: 'test-inputs', plainName: 'Repeating pulse input',
    example: 'PULSE_TRAIN(50, 5, 1, 10)',
    vsRelated: 'vs PULSE: PULSE fires exactly once; PULSE_TRAIN repeats every interval time units — use it for a recurring shock (e.g. a periodic promotion) instead of chaining several PULSE calls together.' },
];
const DELAY_FNS = new Set(['DELAY1', 'DELAY3', 'SMOOTH', 'DELAY_FIXED', 'SMOOTH3', 'DELAY_N', 'SMOOTH_N']);
// 3E (FN-02): stateful non-delay builtins — per-call-site state in the
// integrator (createStatefulState in delays.js), advanced alongside delays.
const STATEFUL_FNS = new Set(['TREND', 'FORECAST', 'NPV', 'SAMPLE_IF_TRUE', 'SAMPLE_ON_CHANGE']);
// 3A (CR-10): stochastic builtins get a parse-time callIndex (see the Call
// branch in createParser) so the integrator can key its per-outer-step draw
// cache by call site — the RK4 fix for noise re-drawn inside sub-stages.
const STOCHASTIC_FNS = new Set(['NORMAL', 'UNIFORM', 'TRIANGULAR', 'EXPONENTIAL', 'POISSON', 'LOGNORMAL', 'PINK_NOISE']);
// 3E (FN-02): Vensim's explicit initial-value delay spellings, accepted as
// parse-time aliases of the 3-argument forms (DELAY1(input, T, initial)
// etc. — the initialOverride plumbing has existed since the CR-04 fix).
// Import compatibility only — the equation editor's picker shows the
// canonical names.
export const FN_ALIASES = { DELAY1I: 'DELAY1', DELAY3I: 'DELAY3', SMOOTHI: 'SMOOTH', SMOOTH3I: 'SMOOTH3' };
// 3I (FN-08/ADR-033): aggregations over a subscripted variable's elements.
// The argument is a BARE variable name (SUM(population)) — the one context
// where a bare reference to a subscripted variable is legal from any
// owner; always a FULL reduction over every element. Exported for the
// validator's checkEquationSubscripts, which exempts exactly this context
// from the strict no-bare-reference rule.
export const AGGREGATION_FNS = new Set(['SUM', 'MEAN', 'VMAX', 'VMIN']);
const BUILTIN_FNS = new Set(FUNCTION_CATALOG.map(f => f.name));

// How many arguments each builtin takes, as [fewest, most]. The evaluator
// reads arguments by position and ignores the rest, so MAX(a, b, c) used to
// run as MAX(a, b), ROUND(x, 2) as ROUND(x) and a two-argument IF_THEN_ELSE
// as a silent 0, each with no error anywhere. Optional arguments are the ones
// the evaluator gives a default (an initial value, a start-up trend).
const FN_ARITY = {
  MAX: [2, 2], MIN: [2, 2], ABS: [1, 1], IF_THEN_ELSE: [3, 3],
  STEP: [2, 2], RAMP: [2, 3], PULSE: [3, 3], PULSE_TRAIN: [4, 4],
  NORMAL: [2, 2], UNIFORM: [2, 2], TRIANGULAR: [3, 3], EXPONENTIAL: [1, 1],
  POISSON: [1, 1], LOGNORMAL: [2, 2], PINK_NOISE: [3, 3],
  DELAY1: [2, 3], DELAY3: [2, 3], SMOOTH: [2, 3], SMOOTH3: [2, 3], DELAY_FIXED: [2, 3],
  DELAY_N: [3, 4], SMOOTH_N: [3, 4],
  LOOKUP: [2, 2], DATA: [1, 2],
  SQRT: [1, 1], EXP: [1, 1], LN: [1, 1], LOG: [1, 1],
  SIN: [1, 1], COS: [1, 1], TAN: [1, 1], ARCSIN: [1, 1], ARCCOS: [1, 1], ARCTAN: [1, 1],
  FLOOR: [1, 1], ROUND: [1, 1], INTEGER: [1, 1], MODULO: [2, 2],
  XIDZ: [3, 3], ZIDZ: [2, 2], INITIAL: [1, 1],
  TREND: [2, 3], FORECAST: [3, 3], NPV: [2, 2], SAMPLE_IF_TRUE: [2, 3], SAMPLE_ON_CHANGE: [2, 3],
  SUM: [1, 1], MEAN: [1, 1], VMAX: [1, 1], VMIN: [1, 1],
};

function arityError(name, shown, count) {
  const [min, max] = FN_ARITY[name];
  const wants = min === max ? `${min} argument${min === 1 ? '' : 's'}` : `${min} to ${max} arguments`;
  const entry = FUNCTION_CATALOG.find(f => f.name === name);
  const hint = (name === 'MAX' || name === 'MIN') && count > max
    ? ` To compare more values, nest them: ${name}(a, ${name}(b, c)).`
    : name === 'ROUND' && count > max
      ? ' ROUND rounds to a whole number; to keep decimals, scale first: ROUND(x * 100) / 100.'
      : '';
  return `${shown} takes ${wants} but this call has ${count}.${entry ? ` It is written ${entry.signature}.` : ''}${hint}`;
}

// UI-facing display names for FUNCTION_CATALOG's `category` field — keeps
// the picker UI from hardcoding these strings a second time.
export const FUNCTION_CATEGORY_LABELS = {
  delays: 'Delays & Smoothing',
  'test-inputs': 'Test Inputs',
  logic: 'Logic & Comparison',
  randomness: 'Randomness',
  lookup: 'Lookup',
  math: 'Math',
  arrays: 'Arrays (Subscripts)', // 3I (FN-08)
};

// UI-facing only (unlike FUNCTION_CATALOG, this does NOT drive the parser —
// comparison/logical operators are baked into the tokenizer/parser above;
// keep this list in sync with them by hand).
export const OPERATOR_CATALOG = [
  { symbol: '<',  label: '<',  description: 'Less than', category: 'comparison' },
  { symbol: '>',  label: '>',  description: 'Greater than', category: 'comparison' },
  { symbol: '<=', label: '<=', description: 'Less than or equal to', category: 'comparison' },
  { symbol: '>=', label: '>=', description: 'Greater than or equal to', category: 'comparison' },
  { symbol: '=',  label: '=',  description: 'Equal to', category: 'comparison' },
  { symbol: '<>', label: '<>', description: 'Not equal to', category: 'comparison' },
  { symbol: 'AND', label: 'AND', description: 'Logical AND — true if both sides are nonzero', category: 'logic' },
  { symbol: 'OR',  label: 'OR',  description: 'Logical OR — true if either side is nonzero', category: 'logic' },
  { symbol: 'NOT', label: 'NOT', description: 'Logical NOT — negate a condition', category: 'logic' },
];

// ── Parser ────────────────────────────────────────────────────────────────────
function createParser(tokens, variableNames) {
  let pos = 0;
  // Assigns each DELAY1/DELAY3/SMOOTH/SMOOTH3/DELAY_FIXED/INITIAL call site
  // a stable index at parse time, once — see the Call-node construction
  // below and integrator.js's getOrCreateDelay/getOrCreateInitial, which key
  // each call's persistent state by this index rather than by the order
  // calls happen to be reached during a given evaluation. That distinction
  // matters because IF_THEN_ELSE only evaluates its taken branch (lazy —
  // see evalNode): a delay call inside the other branch simply isn't
  // visited on a given step, so an evaluation-order-derived counter would
  // silently drift and re-key already-running delay state. A parse-time
  // index can't drift — it's baked into the AST once, before any branch is
  // ever taken. Reset per equation (fresh parser per parseEquation call);
  // only needs to be unique within one equation, not globally, since the
  // caller's key also includes the variable's own id.
  let callCounter = 0;

  const peek  = () => tokens[pos];
  const next  = () => tokens[pos++];

  function expect(type) {
    const t = next();
    if (t.type !== type) throw new Error(`Expected ${describeExpected(type)} here, but found ${describeFound(t)}.`);
    return t;
  }

  // or = and { 'OR' and }
  function parseOr() {
    let left = parseAnd();
    while (peek().type === TT.IDENT && peek().value === 'OR') {
      next();
      left = { type: 'BinOp', op: 'OR', left, right: parseAnd() };
    }
    return left;
  }

  // and = not { 'AND' not }
  function parseAnd() {
    let left = parseNot();
    while (peek().type === TT.IDENT && peek().value === 'AND') {
      next();
      left = { type: 'BinOp', op: 'AND', left, right: parseNot() };
    }
    return left;
  }

  // not = 'NOT' not | comparison   (right-associative, allows "NOT NOT a")
  function parseNot() {
    if (peek().type === TT.IDENT && peek().value === 'NOT') {
      next();
      return { type: 'Not', operand: parseNot() };
    }
    return parseComparison();
  }

  // comparison = expression [ COMPARE expression ]  (non-chaining)
  function parseComparison() {
    const left = parseExpression();
    if (peek().type === TT.COMPARE) {
      const op = next().value;
      const right = parseExpression();
      return { type: 'BinOp', op, left, right };
    }
    return left;
  }

  // expression = term { ('+' | '-') term }
  function parseExpression() {
    let left = parseTerm();
    while (peek().type === TT.PLUS || peek().type === TT.MINUS) {
      const op = next().value;
      left = { type: 'BinOp', op, left, right: parseTerm() };
    }
    return left;
  }

  // term = factor { ('*' | '/') factor }
  function parseTerm() {
    let left = parsePower();
    while (peek().type === TT.STAR || peek().type === TT.SLASH) {
      const op = next().value;
      left = { type: 'BinOp', op, left, right: parsePower() };
    }
    return left;
  }

  // power = base { '^' power }  (right-associative)
  function parsePower() {
    const base = parseUnary();
    if (peek().type === TT.CARET) {
      next();
      return { type: 'BinOp', op: '^', left: base, right: parsePower() };
    }
    return base;
  }

  // unary = '-' unary | base
  function parseUnary() {
    if (peek().type === TT.MINUS) {
      next();
      return { type: 'Unary', op: '-', operand: parseUnary() };
    }
    return parseBase();
  }

  // base = number | '(' expr ')' | ident [ '(' arglist ')' ]
  function parseBase() {
    const t = peek();

    if (t.type === TT.NUM) {
      next();
      return { type: 'Num', value: t.value };
    }

    if (t.type === TT.LPAREN) {
      next();
      const expr = parseOr();
      expect(TT.RPAREN);
      return expr;
    }

    if (t.type === TT.IDENT) {
      next();
      const name = t.value;

      if (peek().type === TT.LPAREN) {
        // Function call. 3E: I-suffixed Vensim delay spellings (DELAY1I
        // etc.) normalise to their canonical 3-argument forms right here,
        // so the rest of the pipeline only ever sees canonical names.
        const canonical = FN_ALIASES[name] || name;
        if (!BUILTIN_FNS.has(canonical)) throw new Error(`'${name}' isn't a known function. Check the spelling, or use "Insert Function" to pick one.`);
        next(); // consume '('
        const args = [];
        // DATA(series, ...): the first argument names an evidence series, not
        // a variable, so it is taken as a bare name (the validator checks it
        // against the model's evidence), the way LOOKUP names a table.
        if (canonical === 'DATA' && peek().type === TT.IDENT
            && (tokens[pos + 1].type === TT.COMMA || tokens[pos + 1].type === TT.RPAREN)) {
          args.push({ type: 'Var', name: next().value });
          if (peek().type === TT.COMMA) { next(); args.push(parseOr()); }
        } else if (peek().type !== TT.RPAREN) {
          args.push(parseOr());
          while (peek().type === TT.COMMA) { next(); args.push(parseOr()); }
        }
        expect(TT.RPAREN);
        const arity = FN_ARITY[canonical];
        if (arity && (args.length < arity[0] || args.length > arity[1])) throw new Error(arityError(canonical, name, args.length));
        const call = { type: 'Call', name: canonical, args };
        // Only stateful calls need a stable identity — everything else
        // (MAX, SQRT, IF_THEN_ELSE itself, ...) is a pure function of its
        // args with no persistent state to key. Stochastic calls (3A/CR-10)
        // count as stateful now too: their per-outer-step draw cache in the
        // integrator is keyed by this same parse-time identity, so RK4's
        // k2-k4 sub-stages reuse k1's draw for the SAME call site instead
        // of drawing fresh noise per sub-stage.
        if (DELAY_FNS.has(canonical) || canonical === 'INITIAL' || STOCHASTIC_FNS.has(canonical) || STATEFUL_FNS.has(canonical)) call.callIndex = callCounter++;
        return call;
      }

      if (name !== 'TIME' && name !== 'DATE' && !variableNames.has(name)) {
        throw new Error(`'${name}' isn't a variable in this model. Check the spelling, or use "Insert Variable" to pick one.`);
      }

      // Indexed reference into a subscripted (array) variable: Var[Element]
      // or, for a multi-dimensional variable, Var[ElementA, ElementB] — one
      // identifier per dimension, comma-separated, same shape as the
      // call-argument loop above. `indices` is always an array (length 1
      // for the ordinary single-dimension case) — there's no separate
      // singular field to keep in sync.
      if (peek().type === TT.LBRACKET) {
        next(); // consume '['
        const indices = [];
        const marked = [];
        const readIndex = () => {
          indices.push(expect(TT.IDENT).value);
          let reduce = false;
          if (peek().type === TT.BANG) { next(); reduce = true; }
          marked.push(reduce);
        };
        readIndex();
        while (peek().type === TT.COMMA) { next(); readIndex(); }
        expect(TT.RBRACKET);
        return { type: 'IndexedVar', name, indices, ...(marked.some(Boolean) ? { marked } : {}) };
      }

      // Variable, TIME, or DATE
      return { type: 'Var', name };
    }

    throw new Error(`Expected a number, a name, or an opening '(' here, but found ${describeFound(t)}.`);
  }

  return { parseOr, getPos: () => pos };
}

// ── Public: parseEquation ─────────────────────────────────────────────────────
export function parseEquation(expression, variableNames = new Set()) {
  if (typeof expression !== 'string' || expression.trim() === '') {
    return { ok: false, error: 'Equation is empty' };
  }
  try {
    const tokens = tokenise(expression.trim());
    const parser = createParser(tokens, variableNames);
    const ast = parser.parseOr();
    const pos = parser.getPos();
    if (tokens[pos].type !== TT.EOF) {
      throw new Error(`The equation seems to end too early — found ${describeFound(tokens[pos])} left over after a complete expression. Check for a missing operator (+ - * /) or an extra ')'.`);
    }
    return { ok: true, ast };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// Only a plain [A-Za-z_][A-Za-z0-9_]* token tokenises as a bare identifier
// (see the tokeniser above) -- anything else (spaces, punctuation, a
// leading digit) needs the quoted-name syntax ("Growth Rate") to round-trip
// through the parser. Single source of truth for both the equation editor
// (which name-insert affordance to use) and renameIdentifierInEquation
// below (whether a renamed reference needs re-quoting).
export const BARE_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

// Every span in `expression` where a bare or quoted identifier token
// exactly equals `name` -- {start, end} character offsets into the
// ORIGINAL (untrimmed) string. Used to detect "is `name` referenced here"
// without a false hit on a substring match (a naive text search for
// 'disposal' would also match 'disposal_rate'; the tokeniser's own
// maximal-munch identifier scanning can't), and as the splice points for
// renameIdentifierInEquation. Unparseable text (e.g. mid-edit) has no
// reliable token boundaries, so it's treated as having no references
// rather than throwing.
export function findIdentifierSpans(expression, name) {
  if (typeof expression !== 'string' || !expression || !name) return [];
  let tokens;
  try { tokens = tokenise(expression); } catch { return []; }
  return tokens.filter(tok => tok.type === TT.IDENT && tok.value === name).map(({ start, end }) => ({ start, end }));
}

// Source locations for actual variable references: exclude function names
// and subscript element labels, even when they share a variable's name.
export function findVariableReferenceSpans(expression, name, variableNames) {
  const parsed = parseEquation(expression, variableNames);
  if (!parsed.ok || !getReferencedVariables(parsed.ast).has(name)) return [];
  const tokens = tokenise(expression);
  let indexDepth = 0;
  return tokens.filter((token, i) => {
    if (token.type === TT.LBRACKET) indexDepth++;
    if (token.type === TT.RBRACKET) indexDepth--;
    return indexDepth === 0 && token.type === TT.IDENT && token.value === name
      && tokens[i + 1]?.type !== TT.LPAREN;
  }).map(({ start, end }) => ({ start, end }));
}

// Rewrites every reference to `oldName` in `expression` to `newName`,
// splicing only the exact identifier spans found above -- every other
// character (spacing, other identifiers, numbers, the quoting style of
// unrelated names) is left byte-for-byte untouched. The replacement is
// quoted only if `newName` itself needs it (BARE_IDENT_RE), independent of
// how the old reference happened to be written, so the result always stays
// idiomatic. This is what makes variableUsage.js's renameVariableEverywhere
// safe to run across every equation in a model on every rename: a name
// that appears nowhere in a given equation is a no-op (returns `expression`
// unchanged, same reference), not a rewrite attempt.
// The element indices in an equation's indexed references — `Var[East]`,
// `Var[East, Widget]` — each with the variable it indexes, its position
// among that reference's indices, and its span. Lets a subscript ELEMENT be
// renamed or found without touching a variable that happens to share its
// name (an index is only ever the token inside a variable's brackets).
// Unparseable text has no reliable token boundaries, so it reports none.
export function findSubscriptIndexSpans(expression) {
  if (typeof expression !== 'string' || !expression) return [];
  let tokens;
  try { tokens = tokenise(expression); } catch { return []; }
  const out = [];
  for (let i = 0; i < tokens.length - 1; i++) {
    if (tokens[i].type !== TT.IDENT || tokens[i + 1].type !== TT.LBRACKET) continue;
    const varName = tokens[i].value;
    let position = 0;
    let j = i + 2;
    while (j < tokens.length && tokens[j].type !== TT.RBRACKET && tokens[j].type !== TT.EOF) {
      if (tokens[j].type === TT.IDENT) {
        // A marked dimension (`Region!`) names a range, not an element;
        // renaming an element must not touch it.
        if (tokens[j + 1]?.type !== TT.BANG) {
          out.push({ varName, position, value: tokens[j].value, start: tokens[j].start, end: tokens[j].end });
        }
      } else if (tokens[j].type === TT.COMMA) position++;
      j++;
    }
    i = j;
  }
  return out;
}

export function renameIdentifierInEquation(expression, oldName, newName) {
  const spans = findIdentifierSpans(expression, oldName);
  if (spans.length === 0) return expression;
  const replacement = BARE_IDENT_RE.test(newName) ? newName : `"${newName}"`;
  let out = expression;
  for (let i = spans.length - 1; i >= 0; i--) {
    out = out.slice(0, spans[i].start) + replacement + out.slice(spans[i].end);
  }
  return out;
}

// ── stochastic samplers (inlined to avoid circular deps) ──────────────────────
function sampleNormalInline(mean, sd, rng) {
  if (sd <= 0) return mean;
  let u1;
  do { u1 = rng(); } while (u1 === 0);
  const u2 = rng();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return mean + sd * z;
}

function sampleUniformInline(min, max, rng) {
  if (min >= max) throw new Error(`UNIFORM: min (${min}) must be < max (${max})`);
  return min + rng() * (max - min);
}

// ── Public: evaluateEquation ──────────────────────────────────────────────────
// `resolvers`, when supplied, is { resolveDelay(fnName, args, callIndex) ->
// number, resolveInitial(getFresh: () => number, callIndex) -> number
// (3A/CR-07: a lazy thunk, only invoked on first capture), and optionally
// sampleDraw(fnName, args, callIndex) -> number (3A/CR-10: per-outer-step
// draw cache for NORMAL/UNIFORM) } — the integrator's hook for turning a
// DELAY1/DELAY3/SMOOTH/SMOOTH3/DELAY_FIXED or INITIAL call into its actual
// numeric value *in place*, so it composes correctly no matter where in the
// expression it appears (nested in arithmetic, passed to MAX/IF_THEN_ELSE,
// etc.) instead of only working when the call is the entire equation. When
// omitted, a delay/INITIAL call still returns its old sentinel object
// (`{__delayRef...}` / `{__initialRef...}`) for backward compatibility with
// callers that don't need delay resolution (e.g. a stock's own initial
// equation, evaluated before any delay state exists).
export function evaluateEquation(ast, scope = {}, rng = null, resolvers = null) {
  return evalNode(ast, scope, rng, resolvers);
}

// RAMP(slope, start, [end]) — the standard SD convention (Vensim, Stella and
// XMILE): 0 before `start`, rising at `slope` from `start`, and holding at
// slope * (end - start) from `end` on. Omitting `end` keeps it rising
// indefinitely, which is what the two-argument form has always done. Shared
// by the tree-walking evaluator and the compiled closures so the two cannot
// drift apart (a third argument used to be parsed and then silently ignored).
function rampValue(a, time) {
  if (!(time >= a[1])) return 0;
  const reached = a[2] === undefined ? time : Math.min(time, a[2]);
  return a[0] * (reached - a[1]);
}

function reduceAggregation(name, values) {
  if (values.length === 0) return 0;
  switch (name) {
    case 'SUM': return values.reduce((x, y) => x + y, 0);
    case 'MEAN': return values.reduce((x, y) => x + y, 0) / values.length;
    case 'VMAX': return values.reduce((x, y) => Math.max(x, y), -Infinity);
    case 'VMIN': return values.reduce((x, y) => Math.min(x, y), Infinity);
    default: return 0;
  }
}

// The curve a LOOKUP call reads. An arrayed table function has one curve per
// element of its declared dimensions; the owner's element picks it. A
// matching owner with no exception for this element falls back to the base
// xyData, which is the shared/default curve.
function tableCurveFor(tf, scope) {
  if (!tf?.exceptTables || !tf.subscripts?.length) return tf;
  const ownerSubs = scope.__ownerSubscripts || [];
  if (!subscriptsEqualOrdered(tf.subscripts, ownerSubs)) return tf;
  const element = scope.__ownerElement;
  const xyData = element ? tf.exceptTables[element] : null;
  return xyData ? { ...tf, xyData } : tf;
}

function evalNode(node, scope, rng, resolvers) {
  switch (node.type) {
    case 'Num':
      return node.value;

    case 'Var': {
      const v = scope[node.name];
      if (v === undefined) throw new Error(`Variable '${node.name}' not found in scope`);
      return Number(v);
    }

    case 'IndexedVar': {
      if (node.marked?.some(Boolean)) {
        throw new Error(`'${node.name}[${node.indices.join(', ')}!]' can only be used inside SUM, MEAN, VMAX or VMIN.`);
      }
      const arr = scope.__arrays?.[node.name];
      const label = node.indices.join(', ');
      if (arr === undefined) throw new Error(`'${node.name}' isn't a subscripted variable, so it can't be indexed with [${label}].`);
      const key = node.indices.join('|');
      const v = arr[key];
      if (v === undefined) throw new Error(`'${node.name}' doesn't have an element named '${label}'.`);
      return Number(v);
    }

    case 'Unary':
      return -evalNode(node.operand, scope, rng, resolvers);

    case 'Not':
      return evalNode(node.operand, scope, rng, resolvers) === 0 ? 1 : 0;

    case 'BinOp': {
      const l = evalNode(node.left, scope, rng, resolvers);
      const r = evalNode(node.right, scope, rng, resolvers);
      switch (node.op) {
        case '+': return l + r;
        case '-': return l - r;
        case '*': return l * r;
        case '/': if (r === 0) throw new Error('Division by zero — the value on the right of \'/\' worked out to 0 during this run. Guard it, e.g. IF_THEN_ELSE(denominator = 0, 0, numerator / denominator).'); return l / r;
        case '^': return Math.pow(l, r);
        case '<': return l < r ? 1 : 0;
        case '>': return l > r ? 1 : 0;
        case '<=': return l <= r ? 1 : 0;
        case '>=': return l >= r ? 1 : 0;
        case '=': return l === r ? 1 : 0;
        case '<>': return l !== r ? 1 : 0;
        case 'AND': return (l !== 0 && r !== 0) ? 1 : 0;
        case 'OR': return (l !== 0 || r !== 0) ? 1 : 0;
        default: throw new Error(`Unknown operator '${node.op}'`);
      }
    }

    case 'Call': {
      const { name, args } = node;
      if (DELAY_FNS.has(name)) {
        // 3A (CR-07): argument errors propagate — the old
        // try/catch-coerce-to-0 here meant DELAY1(Orders / Capacity, 4)
        // with Capacity = 0 silently fed 0 into the delay instead of
        // surfacing the same division error the expression would raise
        // anywhere else in an equation. Silent numerical corruption is
        // strictly worse than a run-stopping error with a good message.
        const evArgs = args.map(a => evalNode(a, scope, rng, resolvers));
        // node.callIndex (assigned once at parse time — see createParser)
        // identifies this exact call site regardless of which branch of an
        // enclosing IF_THEN_ELSE happened to reach it this evaluation.
        if (resolvers?.resolveDelay) return resolvers.resolveDelay(name, evArgs, node.callIndex);
        // No resolver supplied — return sentinel (backward-compat path;
        // integrator routes this to the delay registry when it's the
        // whole equation).
        return { __delayRef: true, fnName: name, args: evArgs };
      }
      if (AGGREGATION_FNS.has(name)) {
        // 3I (FN-08): full reduction over every element of a subscripted
        // variable — the value map is read straight from scope.__arrays
        // (subscripted constants, stocks, and every already-evaluated
        // aux/flow array live there; topological ordering guarantees a
        // referenced array is present before its consumer evaluates).
        //
        // `SUM(x[Region!])` is a PARTIAL reduction: the marked dimensions are
        // summed, the others stay live in the owner's element. The owner must
        // be subscripted on exactly the remaining dimensions, in target
        // order, so `SUM(price[Region!])` on a Product-only owner means "both
        // regions, this product".
        const arg = args[0];
        if (arg?.type === 'Var') {
          const arr = scope.__arrays?.[arg.name];
          if (arr === undefined) throw new Error(`${name}: '${arg.name}' isn't a subscripted variable — ${name} aggregates a variable's elements.`);
          return reduceAggregation(name, Object.values(arr).map(Number));
        }
        if (arg?.type === 'IndexedVar' && arg.marked?.some(Boolean)) {
          const allSubs = scope.__subscriptsByName?.[arg.name];
          const ranges = scope.__subscriptRanges || {};
          if (!allSubs) throw new Error(`${name}: '${arg.name}' isn't a subscripted variable.`);
          if (arg.indices.some((_, i) => !arg.marked[i])) {
            throw new Error(`${name}: mark every dimension in a partial reduction, e.g. ${name}(${arg.name}[Region!]).`);
          }
          const markedIds = arg.indices.map(token => Object.keys(ranges).find(id => id === token || ranges[id]?.name === token));
          if (markedIds.some(id => !id)) {
            throw new Error(`${name}: unknown dimension '${arg.indices.find((_, i) => !markedIds[i])}' in ${arg.name}[…!].`);
          }
          const marked = new Set(markedIds);
          const unknown = markedIds.find(id => !allSubs.includes(id));
          if (unknown) throw new Error(`${name}: '${arg.name}' is not subscripted by '${ranges[unknown]?.name || unknown}'.`);
          const live = allSubs.filter(id => !marked.has(id));
          const ownerSubs = scope.__ownerSubscripts || [];
          if (ownerSubs.length !== live.length || ownerSubs.some((id, i) => id !== live[i])) {
            const liveNames = live.map(id => ranges[id]?.name || id).join(', ') || 'no dimensions';
            throw new Error(`${name}(${arg.name}[${arg.indices.join(', ')}!]) leaves ${liveNames}; the equation must be on a variable subscripted by exactly ${liveNames}.`);
          }
          const ownerParts = (scope.__ownerElement || '').split('|');
          const arr = scope.__arrays?.[arg.name];
          if (arr === undefined) throw new Error(`${name}: '${arg.name}' has no values yet.`);
          const values = [];
          for (const [key, val] of Object.entries(arr)) {
            const parts = String(key).split('|');
            let liveIndex = 0;
            let matches = true;
            for (let pos = 0; pos < allSubs.length; pos++) {
              if (marked.has(allSubs[pos])) continue;
              if (parts[pos] !== ownerParts[liveIndex]) { matches = false; break; }
              liveIndex++;
            }
            if (matches) values.push(Number(val));
          }
          return reduceAggregation(name, values);
        }
        throw new Error(`${name}: the argument must be a subscripted variable's name (${name}(population)) or a marked dimension (${name}(price[Region!])).`);
      }
      if (STATEFUL_FNS.has(name)) {
        // 3E (FN-02): TREND/FORECAST/NPV/SAMPLE_IF_TRUE — per-call-site
        // state in the integrator (resolvers.resolveStateful), advanced
        // alongside delays. Same eager argument evaluation and parse-time
        // callIndex identity as the delay branch above.
        const evArgs = args.map(a => evalNode(a, scope, rng, resolvers));
        if (resolvers?.resolveStateful) return resolvers.resolveStateful(name, evArgs, node.callIndex);
        // No resolver — sentinel, same backward-compat contract as delays.
        return { __statefulRef: true, fnName: name, args: evArgs };
      }
      if (name === 'INITIAL') {
        // 3A (CR-07): the argument is now passed as a lazy thunk, not an
        // eagerly-evaluated value. Two behaviours fall out, both wanted:
        // an argument that throws on the FIRST evaluation (the capture)
        // propagates its real error instead of being coerced to 0, while
        // an argument that only starts throwing LATER in the run (e.g.
        // 1/(10-TIME) once TIME reaches 10) can no longer abort a run
        // whose INITIAL value was captured long ago — after capture the
        // argument is simply never evaluated again (the old code
        // re-evaluated it every call and threw the result away).
        if (resolvers?.resolveInitial) {
          return resolvers.resolveInitial(() => evalNode(args[0], scope, rng, resolvers), node.callIndex);
        }
        // No resolver supplied — return sentinel (backward-compat path,
        // eager since there is no capture registry to defer to).
        return { __initialRef: true, value: evalNode(args[0], scope, rng, resolvers) };
      }
      if (name === 'LOOKUP') {
        // LOOKUP(tableName, x) — first arg is a Var node naming a table
        // function, NOT a generic expression (evaluating it normally would
        // read the table function's pre-computed scalar from scope).
        if (!args[0] || args[0].type !== 'Var') {
          throw new Error('LOOKUP: first argument must be a table function name (not an expression).');
        }
        const tfName = args[0].name;
        const tableFns = scope.__tableFunctions;
        const tf = tableFns?.[tfName];
        if (!tf) throw new Error(`LOOKUP: unknown table function '${tfName}'.`);
        const x = evalNode(args[1], scope, rng, resolvers);
        return interpolateTable(tableCurveFor(tf, scope), x);
      }
      if (name === 'DATA') {
        if (!args[0] || args[0].type !== 'Var') {
          throw new Error('DATA: first argument must be a data series name (not an expression).');
        }
        return evaluateData(args[0].name, scope.TIME ?? 0, scope,
          args[1] !== undefined ? () => evalNode(args[1], scope, rng, resolvers) : null);
      }
      if (name === 'IF_THEN_ELSE') {
        // Lazy: evaluate ONLY the taken branch. Evaluating both branches
        // unconditionally (as every other builtin below does, since they're
        // all pure functions of already-available values) defeated the
        // engine's own documented div-by-zero guard — the '/' operator's
        // error message tells users to write
        // IF_THEN_ELSE(denominator = 0, 0, numerator / denominator), but
        // eager evaluation ran `numerator / denominator` regardless of which
        // branch the condition selected, throwing anyway. `args[1]`/
        // `args[2]` can be undefined for a malformed 2-arg call (the parser
        // doesn't enforce arity) — evalNode(undefined) would throw, so this
        // falls back to the old behavior for that case (a[2] undefined ->
        // returns undefined, same as before).
        const cond = args[0] !== undefined ? evalNode(args[0], scope, rng, resolvers) : undefined;
        const branch = cond !== 0 ? args[1] : args[2];
        return branch !== undefined ? evalNode(branch, scope, rng, resolvers) : undefined;
      }
      const a = args.map(arg => evalNode(arg, scope, rng, resolvers));
      const TIME = scope.TIME ?? 0;
      switch (name) {
        case 'MAX': return Math.max(a[0], a[1]);
        case 'MIN': return Math.min(a[0], a[1]);
        case 'ABS': return Math.abs(a[0]);
        case 'STEP': return TIME >= a[1] ? a[0] : 0;
        case 'RAMP': return rampValue(a, TIME);
        case 'PULSE': return (TIME >= a[1] && TIME < a[1] + a[2]) ? a[0] : 0;
        // 3A (CR-10): when the integrator supplies a sampleDraw resolver,
        // the draw is cached per (call site, outer step) there — RK4's
        // k2-k4 sub-stages reuse k1's noise instead of re-drawing, which
        // is what makes RK4 over stochastic terms a valid scheme (noise
        // held constant across one step's sub-stages, per CLAUDE.md §5's
        // "sample stochastic terms" as a distinct per-step stage). Without
        // a resolver (stock initials, direct evaluateEquation callers) the
        // draw happens inline, once, as before.
        case 'NORMAL': return rng ? (resolvers?.sampleDraw ? resolvers.sampleDraw('NORMAL', a, node.callIndex) : sampleNormalInline(a[0], a[1], rng)) : a[0];
        case 'UNIFORM': return rng ? (resolvers?.sampleDraw ? resolvers.sampleDraw('UNIFORM', a, node.callIndex) : sampleUniformInline(a[0], a[1], rng)) : (a[0] + a[1]) / 2;
        // 3E (FN-13): the same sampleDraw routing (per-outer-step draw
        // cache, CR-10) as NORMAL/UNIFORM. Without stochastic terms
        // enabled (rng null) each returns its deterministic central value.
        case 'TRIANGULAR': return rng ? (resolvers?.sampleDraw ? resolvers.sampleDraw('TRIANGULAR', a, node.callIndex) : sampleTriangular(a[0], a[1], a[2], rng)) : a[1];
        case 'EXPONENTIAL': return rng ? (resolvers?.sampleDraw ? resolvers.sampleDraw('EXPONENTIAL', a, node.callIndex) : sampleExponential(a[0], rng)) : a[0];
        case 'POISSON': return rng ? (resolvers?.sampleDraw ? resolvers.sampleDraw('POISSON', a, node.callIndex) : samplePoisson(a[0], rng)) : a[0];
        case 'LOGNORMAL': return rng ? (resolvers?.sampleDraw ? resolvers.sampleDraw('LOGNORMAL', a, node.callIndex) : sampleLognormal(a[0], a[1], rng)) : Math.exp(a[0]);
        // ADR-049: pink noise is stateful, so it only varies under the
        // integrator's per-call-site cache; elsewhere (stock initials,
        // direct evaluation) it is at its starting value, the mean.
        case 'PINK_NOISE': return rng && resolvers?.sampleDraw ? resolvers.sampleDraw('PINK_NOISE', a, node.callIndex) : a[0];
        case 'SQRT': return Math.sqrt(a[0]);
        case 'EXP': return Math.exp(a[0]);
        case 'LN': return Math.log(a[0]);
        case 'LOG': return Math.log10(a[0]);
        case 'SIN': return Math.sin(a[0]);
        case 'COS': return Math.cos(a[0]);
        case 'TAN': return Math.tan(a[0]);
        case 'ARCSIN': return Math.asin(a[0]);
        case 'ARCCOS': return Math.acos(a[0]);
        case 'ARCTAN': return Math.atan(a[0]);
        case 'FLOOR': return Math.floor(a[0]);
        // Always-non-negative remainder (the SD/Vensim convention) rather
        // than JS's own '%', which can return a negative result for a
        // negative dividend (-1 % 3 === -1 in JS; MODULO(-1, 3) === 2 here).
        case 'MODULO': return ((a[0] % a[1]) + a[1]) % a[1];
        case 'ROUND': return Math.round(a[0]);
        case 'INTEGER': return Math.trunc(a[0]);
        case 'XIDZ': return a[1] === 0 ? a[2] : a[0] / a[1];
        case 'ZIDZ': return a[1] === 0 ? 0 : a[0] / a[1];
        case 'PULSE_TRAIN': return (TIME >= a[1] && ((TIME - a[1]) % a[3]) < a[2]) ? a[0] : 0;
        default: throw new Error(`Unknown function '${name}'`);
      }
    }

    default:
      throw new Error(`Unknown AST node type '${node.type}'`);
  }
}

// ── Compiled evaluation (Phase 5d) ────────────────────────────────────────────
// compileEquation(ast) turns a parsed equation into a closure that computes
// exactly what evaluateEquation(ast, …) computes, without walking the tree
// on every call. Closures, not generated source: the site's CSP forbids
// eval and new Function.
//
// Every closure mirrors its evalNode case line for line: the same operands
// evaluated in the same order, the same Number() conversions, the same
// errors thrown at the same moment (never at compile time, so an error in an
// untaken IF_THEN_ELSE branch still never fires). Anything rare or unusual
// (aggregations, malformed calls, unknown node types) is not compiled at all:
// its closure just calls evalNode, so it is identical by construction.
// tests/engine/compileEquation.test.js checks both paths give the same bits.
const compiledCache = new WeakMap();

export function compileEquation(ast) {
  if (ast === null || typeof ast !== 'object') return (scope, rng, resolvers) => evalNode(ast, scope, rng, resolvers);
  let fn = compiledCache.get(ast);
  if (!fn) {
    fn = compileNode(ast);
    compiledCache.set(ast, fn);
  }
  return fn;
}

export function evaluateCompiled(ast, scope = {}, rng = null, resolvers = null) {
  return compileEquation(ast)(scope, rng, resolvers);
}

const DIVISION_BY_ZERO = 'Division by zero — the value on the right of \'/\' worked out to 0 during this run. Guard it, e.g. IF_THEN_ELSE(denominator = 0, 0, numerator / denominator).';

function interpreted(node) {
  return (scope, rng, resolvers) => evalNode(node, scope, rng, resolvers);
}

function compileNode(node) {
  if (node === null || typeof node !== 'object') return interpreted(node);
  switch (node.type) {
    case 'Num': {
      const value = node.value;
      return () => value;
    }

    case 'Var': {
      const name = node.name;
      return scope => {
        const v = scope[name];
        if (v === undefined) throw new Error(`Variable '${name}' not found in scope`);
        return Number(v);
      };
    }

    case 'IndexedVar': {
      if (node.marked?.some(Boolean) || !Array.isArray(node.indices)) return interpreted(node);
      const name = node.name;
      const label = node.indices.join(', ');
      const key = node.indices.join('|');
      return scope => {
        const arr = scope.__arrays?.[name];
        if (arr === undefined) throw new Error(`'${name}' isn't a subscripted variable, so it can't be indexed with [${label}].`);
        const v = arr[key];
        if (v === undefined) throw new Error(`'${name}' doesn't have an element named '${label}'.`);
        return Number(v);
      };
    }

    case 'Unary': {
      const operand = compileNode(node.operand);
      return (scope, rng, resolvers) => -operand(scope, rng, resolvers);
    }

    case 'Not': {
      const operand = compileNode(node.operand);
      return (scope, rng, resolvers) => operand(scope, rng, resolvers) === 0 ? 1 : 0;
    }

    case 'BinOp':
      return compileBinOp(node);

    case 'Call':
      return compileCall(node);

    default:
      return interpreted(node);
  }
}

function compileBinOp(node) {
  const L = compileNode(node.left);
  const R = compileNode(node.right);
  switch (node.op) {
    case '+': return (s, g, v) => { const l = L(s, g, v); const r = R(s, g, v); return l + r; };
    case '-': return (s, g, v) => { const l = L(s, g, v); const r = R(s, g, v); return l - r; };
    case '*': return (s, g, v) => { const l = L(s, g, v); const r = R(s, g, v); return l * r; };
    case '/': return (s, g, v) => { const l = L(s, g, v); const r = R(s, g, v); if (r === 0) throw new Error(DIVISION_BY_ZERO); return l / r; };
    case '^': return (s, g, v) => { const l = L(s, g, v); const r = R(s, g, v); return Math.pow(l, r); };
    case '<': return (s, g, v) => { const l = L(s, g, v); const r = R(s, g, v); return l < r ? 1 : 0; };
    case '>': return (s, g, v) => { const l = L(s, g, v); const r = R(s, g, v); return l > r ? 1 : 0; };
    case '<=': return (s, g, v) => { const l = L(s, g, v); const r = R(s, g, v); return l <= r ? 1 : 0; };
    case '>=': return (s, g, v) => { const l = L(s, g, v); const r = R(s, g, v); return l >= r ? 1 : 0; };
    case '=': return (s, g, v) => { const l = L(s, g, v); const r = R(s, g, v); return l === r ? 1 : 0; };
    case '<>': return (s, g, v) => { const l = L(s, g, v); const r = R(s, g, v); return l !== r ? 1 : 0; };
    case 'AND': return (s, g, v) => { const l = L(s, g, v); const r = R(s, g, v); return (l !== 0 && r !== 0) ? 1 : 0; };
    case 'OR': return (s, g, v) => { const l = L(s, g, v); const r = R(s, g, v); return (l !== 0 || r !== 0) ? 1 : 0; };
    default: return interpreted(node);
  }
}

// The value of every argument, in order — evalNode's `args.map(...)`.
function compileArgs(args) {
  const fns = args.map(compileNode);
  return (s, g, v) => fns.map(f => f(s, g, v));
}

function compileCall(node) {
  const { name, args, callIndex } = node;
  if (!Array.isArray(args)) return interpreted(node);

  if (DELAY_FNS.has(name)) {
    const evalArgs = compileArgs(args);
    return (s, g, v) => {
      const evArgs = evalArgs(s, g, v);
      if (v?.resolveDelay) return v.resolveDelay(name, evArgs, callIndex);
      return { __delayRef: true, fnName: name, args: evArgs };
    };
  }
  if (AGGREGATION_FNS.has(name)) return interpreted(node);
  if (STATEFUL_FNS.has(name)) {
    const evalArgs = compileArgs(args);
    return (s, g, v) => {
      const evArgs = evalArgs(s, g, v);
      if (v?.resolveStateful) return v.resolveStateful(name, evArgs, callIndex);
      return { __statefulRef: true, fnName: name, args: evArgs };
    };
  }
  if (name === 'INITIAL') {
    if (args[0] === undefined) return interpreted(node);
    const arg = compileNode(args[0]);
    return (s, g, v) => {
      if (v?.resolveInitial) return v.resolveInitial(() => arg(s, g, v), callIndex);
      return { __initialRef: true, value: arg(s, g, v) };
    };
  }
  if (name === 'LOOKUP') {
    if (!args[0] || args[0].type !== 'Var' || args[1] === undefined) return interpreted(node);
    const tfName = args[0].name;
    const X = compileNode(args[1]);
    return (s, g, v) => {
      const tableFns = s.__tableFunctions;
      const tf = tableFns?.[tfName];
      if (!tf) throw new Error(`LOOKUP: unknown table function '${tfName}'.`);
      const x = X(s, g, v);
      return interpolateTable(tableCurveFor(tf, s), x);
    };
  }
  if (name === 'DATA') {
    if (!args[0] || args[0].type !== 'Var') return interpreted(node);
    const seriesName = args[0].name;
    const FB = args[1] !== undefined ? compileNode(args[1]) : null;
    return (s, g, v) => evaluateData(seriesName, s.TIME ?? 0, s, FB ? () => FB(s, g, v) : null);
  }
  if (name === 'IF_THEN_ELSE') {
    if (args[0] === undefined || args[1] === undefined || args[2] === undefined) return interpreted(node);
    const C = compileNode(args[0]);
    const T = compileNode(args[1]);
    const E = compileNode(args[2]);
    return (s, g, v) => (C(s, g, v) !== 0 ? T(s, g, v) : E(s, g, v));
  }

  const evalArgs = compileArgs(args);
  const pick = builtin(name, callIndex);
  if (!pick) return interpreted(node);
  return (s, g, v) => {
    const a = evalArgs(s, g, v);
    const TIME = s.TIME ?? 0;
    return pick(a, TIME, g, v);
  };
}

// The generic built-ins' arithmetic, exactly as evalNode's switch has it.
function builtin(name, callIndex) {
  switch (name) {
    case 'MAX': return a => Math.max(a[0], a[1]);
    case 'MIN': return a => Math.min(a[0], a[1]);
    case 'ABS': return a => Math.abs(a[0]);
    case 'STEP': return (a, TIME) => TIME >= a[1] ? a[0] : 0;
    case 'RAMP': return (a, TIME) => rampValue(a, TIME);
    case 'PULSE': return (a, TIME) => (TIME >= a[1] && TIME < a[1] + a[2]) ? a[0] : 0;
    case 'NORMAL': return (a, TIME, rng, resolvers) => rng ? (resolvers?.sampleDraw ? resolvers.sampleDraw('NORMAL', a, callIndex) : sampleNormalInline(a[0], a[1], rng)) : a[0];
    case 'UNIFORM': return (a, TIME, rng, resolvers) => rng ? (resolvers?.sampleDraw ? resolvers.sampleDraw('UNIFORM', a, callIndex) : sampleUniformInline(a[0], a[1], rng)) : (a[0] + a[1]) / 2;
    case 'TRIANGULAR': return (a, TIME, rng, resolvers) => rng ? (resolvers?.sampleDraw ? resolvers.sampleDraw('TRIANGULAR', a, callIndex) : sampleTriangular(a[0], a[1], a[2], rng)) : a[1];
    case 'EXPONENTIAL': return (a, TIME, rng, resolvers) => rng ? (resolvers?.sampleDraw ? resolvers.sampleDraw('EXPONENTIAL', a, callIndex) : sampleExponential(a[0], rng)) : a[0];
    case 'POISSON': return (a, TIME, rng, resolvers) => rng ? (resolvers?.sampleDraw ? resolvers.sampleDraw('POISSON', a, callIndex) : samplePoisson(a[0], rng)) : a[0];
    case 'LOGNORMAL': return (a, TIME, rng, resolvers) => rng ? (resolvers?.sampleDraw ? resolvers.sampleDraw('LOGNORMAL', a, callIndex) : sampleLognormal(a[0], a[1], rng)) : Math.exp(a[0]);
    case 'PINK_NOISE': return (a, TIME, rng, resolvers) => rng && resolvers?.sampleDraw ? resolvers.sampleDraw('PINK_NOISE', a, callIndex) : a[0];
    case 'SQRT': return a => Math.sqrt(a[0]);
    case 'EXP': return a => Math.exp(a[0]);
    case 'LN': return a => Math.log(a[0]);
    case 'LOG': return a => Math.log10(a[0]);
    case 'SIN': return a => Math.sin(a[0]);
    case 'COS': return a => Math.cos(a[0]);
    case 'TAN': return a => Math.tan(a[0]);
    case 'ARCSIN': return a => Math.asin(a[0]);
    case 'ARCCOS': return a => Math.acos(a[0]);
    case 'ARCTAN': return a => Math.atan(a[0]);
    case 'FLOOR': return a => Math.floor(a[0]);
    case 'MODULO': return a => ((a[0] % a[1]) + a[1]) % a[1];
    case 'ROUND': return a => Math.round(a[0]);
    case 'INTEGER': return a => Math.trunc(a[0]);
    case 'XIDZ': return a => a[1] === 0 ? a[2] : a[0] / a[1];
    case 'ZIDZ': return a => a[1] === 0 ? 0 : a[0] / a[1];
    case 'PULSE_TRAIN': return (a, TIME) => (TIME >= a[1] && ((TIME - a[1]) % a[3]) < a[2]) ? a[0] : 0;
    default: return null; // unknown: interpreted, so its error is evalNode's own
  }
}

// ── Helper: variable names referenced in an AST ───────────────────────────────
export function getReferencedVariables(ast) {
  const refs = new Set();
  function walk(node) {
    if (!node) return;
    if (node.type === 'Var' || node.type === 'IndexedVar') refs.add(node.name);
    if (node.left) walk(node.left);
    if (node.right) walk(node.right);
    if (node.operand) walk(node.operand);
    if (node.args) {
      // DATA's first argument names an evidence series, not a variable.
      const isData = node.type === 'Call' && node.name === 'DATA';
      node.args.forEach((arg, i) => { if (!(isData && i === 0)) walk(arg); });
    }
  }
  walk(ast);
  return refs;
}

// ── Helper: variable names a computed value needs available BEFORE it can
// be evaluated — for dependency-ordering (integrator.js's topologicalSort)
// only. Identical to getReferencedVariables except a LOOKUP(tableName, x)
// call's first argument is excluded: LOOKUP reads the table function's
// static xyData directly (scope.__tableFunctions), it never reads
// scope[tableName] — the auto-computed value a BARE reference to that same
// name (used without LOOKUP) would read instead. So naming a table function
// as a LOOKUP target creates no "must be computed first" requirement, unlike
// every other kind of reference. Every other caller of
// getReferencedVariables (validator's undefined-reference check, causal
// link sync, the Table view's Inputs column, loop detection) still wants
// the LOOKUP target included — it's a real, meaningful reference for those
// purposes — so this stays a separate function rather than a flag on it.
export function getComputeDependencies(ast) {
  const refs = new Set();
  function walk(node) {
    if (!node) return;
    if (node.type === 'Var' || node.type === 'IndexedVar') refs.add(node.name);
    if (node.left) walk(node.left);
    if (node.right) walk(node.right);
    if (node.operand) walk(node.operand);
    if (node.args) {
      const isLookup = node.type === 'Call' && (node.name === 'LOOKUP' || node.name === 'DATA');
      node.args.forEach((arg, i) => { if (!(isLookup && i === 0)) walk(arg); });
    }
  }
  walk(ast);
  return refs;
}

// ── Helper: hard-coded numbers ─────────────────────────────────────────────────
// Loop's build rule: every meaningful value in an equation is a named
// constant that can be seen, documented and changed. 0 and 1 are the
// trivial exceptions (1 - fraction, MAX(0, x)). A literal under a unary
// minus is reported as its signed value, so -1 is exempt too.
const TRIVIAL_NUMBERS = new Set([0, 1]);
export function getHardCodedNumbers(ast) {
  const found = [];
  function walk(node) {
    if (!node) return;
    if (node.type === 'Num') {
      if (!TRIVIAL_NUMBERS.has(node.value)) found.push(node.value);
      return;
    }
    if (node.type === 'Unary' && node.op === '-' && node.operand?.type === 'Num') {
      if (!TRIVIAL_NUMBERS.has(node.operand.value)) found.push(-node.operand.value);
      return;
    }
    if (node.left) walk(node.left);
    if (node.right) walk(node.right);
    if (node.operand) walk(node.operand);
    if (node.args) node.args.forEach(walk);
  }
  walk(ast);
  return found;
}

// ── Helper: how many first-order stages a delay call runs as ─────────────────
// DELAY1/SMOOTH are one lag; DELAY3/SMOOTH3 are three of T/3; DELAY_N/SMOOTH_N
// are N of T/N (N from the third argument, a plain number). DELAY_FIXED is a
// pipeline, not a lag. An explicit Euler step is stable only while DT is
// shorter than twice a stage's own time constant, so a step size has to be
// judged against T / stages, not T.
export function delayStageCount(node) {
  if (!node || node.type !== 'Call') return 1;
  if (node.name === 'DELAY3' || node.name === 'SMOOTH3') return 3;
  if (node.name === 'DELAY_N' || node.name === 'SMOOTH_N') {
    const n = node.args[2]?.type === 'Num' ? Math.round(node.args[2].value) : 1;
    return Number.isFinite(n) && n > 1 ? n : 1;
  }
  return 1;
}

// ── Helper: delay time constants (numeric literals as second arg) ──────────────
// Each is the delay time as written; delayStageCount says how many stages share it.
export function getDelayTimeConstants(ast) {
  return getDelayCalls(ast).map(c => c.time);
}

// Literal-time delay calls: { time, stages } for each.
export function getDelayCalls(ast) {
  const calls = [];
  function walk(node) {
    if (!node) return;
    if (node.type === 'Call' && DELAY_FNS.has(node.name) && node.args[1]?.type === 'Num') {
      calls.push({ name: node.name, time: node.args[1].value, stages: delayStageCount(node) });
    }
    if (node.left) walk(node.left);
    if (node.right) walk(node.right);
    if (node.operand) walk(node.operand);
    if (node.args) node.args.forEach(walk);
  }
  walk(ast);
  return calls;
}

// ── Helper: does this equation contain a DELAY1/DELAY3/SMOOTH/SMOOTH3/
// DELAY_FIXED or INITIAL call anywhere? ─────────────────────────────────────
// Lets the integrator skip building a `resolvers` object (two closures,
// allocated fresh) for the vast majority of flow/aux equations that never
// touch a delay or INITIAL — evaluateAuxsAndFlows runs this per equation per
// RK4 sub-stage, so that allocation is on the hottest path in the engine.
// Computed once per equation at model-build time, not per simulation step.
export function usesDelayOrInitial(ast) {
  function walk(node) {
    if (!node) return false;
    // 3E: STATEFUL_FNS (TREND/FORECAST/NPV/SAMPLE_IF_TRUE) ride the same
    // resolver machinery as delays, so they gate resolver creation too.
    if (node.type === 'Call' && (DELAY_FNS.has(node.name) || STATEFUL_FNS.has(node.name) || node.name === 'INITIAL')) return true;
    if (node.left && walk(node.left)) return true;
    if (node.right && walk(node.right)) return true;
    if (node.operand && walk(node.operand)) return true;
    if (node.args && node.args.some(walk)) return true;
    return false;
  }
  return walk(ast);
}

// 3A (CR-10): same shape as usesDelayOrInitial above, for the same
// hot-path reason — the integrator builds a resolvers object (allocation +
// closures per equation per sub-stage) only for equations that actually
// need one, and a stochastic call now needs one too (its per-outer-step
// draw cache lives behind resolvers.sampleDraw).
export function usesStochastic(ast) {
  function walk(node) {
    if (!node) return false;
    if (node.type === 'Call' && STOCHASTIC_FNS.has(node.name)) return true;
    if (node.left && walk(node.left)) return true;
    if (node.right && walk(node.right)) return true;
    if (node.operand && walk(node.operand)) return true;
    if (node.args && node.args.some(walk)) return true;
    return false;
  }
  return walk(ast);
}
