import { describe, test, expect } from 'vitest';
import { parseEquation, evaluateEquation, getReferencedVariables, getComputeDependencies, findIdentifierSpans, renameIdentifierInEquation, BARE_IDENT_RE } from '../../src/engine/equations.js';
import { createPrng } from '../../src/engine/distributions.js';

describe('parseEquation', () => {
  test("'2 + 3' with empty variableNames → ok:true, evaluates to 5", () => {
    const r = parseEquation('2 + 3', new Set());
    expect(r.ok).toBe(true);
    expect(evaluateEquation(r.ast, {})).toBe(5);
  });

  test("'a * b' with variableNames={'a','b'} → ok:true", () => {
    const r = parseEquation('a * b', new Set(['a', 'b']));
    expect(r.ok).toBe(true);
    expect(evaluateEquation(r.ast, { a: 3, b: 4 })).toBe(12);
  });

  test("'TIME * 0.1' with empty variableNames → ok:true (TIME always valid)", () => {
    const r = parseEquation('TIME * 0.1', new Set());
    expect(r.ok).toBe(true);
    expect(evaluateEquation(r.ast, { TIME: 10 })).toBeCloseTo(1.0);
  });

  test("'DATE * 0.1' with empty variableNames → ok:true (DATE always valid)", () => {
    const r = parseEquation('DATE * 0.1', new Set());
    expect(r.ok).toBe(true);
    expect(evaluateEquation(r.ast, { DATE: 10 })).toBeCloseTo(1.0);
  });

  test("'DATE' with scope.DATE undefined throws 'not found in scope'", () => {
    const r = parseEquation('DATE', new Set());
    expect(r.ok).toBe(true);
    expect(() => evaluateEquation(r.ast, {})).toThrow(/DATE.*not found in scope/);
  });

  test("'MAX(a, b)' → ok:true", () => {
    const r = parseEquation('MAX(a, b)', new Set(['a', 'b']));
    expect(r.ok).toBe(true);
    expect(evaluateEquation(r.ast, { a: 3, b: 7 })).toBe(7);
  });

  test("'IF_THEN_ELSE(1, 10, 20)' → ok:true, evaluates to 10", () => {
    const r = parseEquation('IF_THEN_ELSE(1, 10, 20)', new Set());
    expect(r.ok).toBe(true);
    expect(evaluateEquation(r.ast, {})).toBe(10);
  });

  test("'IF_THEN_ELSE(0, 10, 20)' evaluates to 20", () => {
    const r = parseEquation('IF_THEN_ELSE(0, 10, 20)', new Set());
    expect(r.ok).toBe(true);
    expect(evaluateEquation(r.ast, {})).toBe(20);
  });

  test("'STEP(5, 3)' with TIME=4 evaluates to 5", () => {
    const r = parseEquation('STEP(5, 3)', new Set());
    expect(r.ok).toBe(true);
    expect(evaluateEquation(r.ast, { TIME: 4 })).toBe(5);
  });

  test("'STEP(5, 3)' with TIME=2 evaluates to 0", () => {
    const r = parseEquation('STEP(5, 3)', new Set());
    expect(r.ok).toBe(true);
    expect(evaluateEquation(r.ast, { TIME: 2 })).toBe(0);
  });

  test("'UNKNOWN_VAR' with empty variableNames → ok:false, error mentions variable name", () => {
    const r = parseEquation('UNKNOWN_VAR', new Set());
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/UNKNOWN_VAR/);
  });

  test("'UNKNOWN_FN(1)' → ok:false, error mentions function name", () => {
    const r = parseEquation('UNKNOWN_FN(1)', new Set());
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/UNKNOWN_FN/);
  });

  test("'2 + * 3' → ok:false (syntax error)", () => {
    const r = parseEquation('2 + * 3', new Set());
    expect(r.ok).toBe(false);
  });

  test("'' (empty string) → ok:false", () => {
    const r = parseEquation('', new Set());
    expect(r.ok).toBe(false);
  });

  test("'(2 + 3' (unclosed paren) → ok:false", () => {
    const r = parseEquation('(2 + 3', new Set());
    expect(r.ok).toBe(false);
  });

  test("'DELAY1(x, 5)' → ok:true, evaluating returns __delayRef sentinel", () => {
    const r = parseEquation('DELAY1(x, 5)', new Set(['x']));
    expect(r.ok).toBe(true);
    const result = evaluateEquation(r.ast, { x: 1 });
    expect(result).toMatchObject({ __delayRef: true, fnName: 'DELAY1' });
  });

  test("'2 * DELAY1(x, 5)' with a resolver resolves in place instead of leaking the sentinel into arithmetic (regression: nested delay calls used to evaluate to NaN)", () => {
    const r = parseEquation('2 * DELAY1(x, 5)', new Set(['x']));
    expect(r.ok).toBe(true);
    const resolvers = {
      resolveDelay: (fnName, args) => {
        expect(fnName).toBe('DELAY1');
        expect(args).toEqual([1, 5]);
        return 7;
      },
    };
    const result = evaluateEquation(r.ast, { x: 1 }, null, resolvers);
    expect(result).toBe(14);
  });

  test("'MAX(DELAY1(x, 5), 0)' with a resolver composes correctly even nested inside another builtin's argument list", () => {
    const r = parseEquation('MAX(DELAY1(x, 5), 0)', new Set(['x']));
    expect(r.ok).toBe(true);
    const resolvers = { resolveDelay: () => -3 };
    const result = evaluateEquation(r.ast, { x: 1 }, null, resolvers);
    expect(result).toBe(0);
  });

  test("without a resolver, '2 * DELAY1(x, 5)' still leaks the sentinel into arithmetic as NaN — documents the pre-fix behavior callers must supply a resolver to avoid", () => {
    const r = parseEquation('2 * DELAY1(x, 5)', new Set(['x']));
    expect(r.ok).toBe(true);
    const result = evaluateEquation(r.ast, { x: 1 });
    expect(result).toBeNaN();
  });

  describe('quoted identifiers (variable names with spaces)', () => {
    test('a bare name with a space fails to parse as two adjacent tokens', () => {
      const r = parseEquation('Growth Rate * 2', new Set(['Growth Rate']));
      expect(r.ok).toBe(false);
    });

    test('the same name, quoted, parses and evaluates correctly', () => {
      const r = parseEquation('"Growth Rate" * 2', new Set(['Growth Rate']));
      expect(r.ok).toBe(true);
      expect(evaluateEquation(r.ast, { 'Growth Rate': 5 })).toBe(10);
      expect(getReferencedVariables(r.ast)).toEqual(new Set(['Growth Rate']));
    });

    test('quoted name combined with a bare name in the same equation', () => {
      const r = parseEquation('"Growth Rate" * rate', new Set(['Growth Rate', 'rate']));
      expect(r.ok).toBe(true);
      expect(evaluateEquation(r.ast, { 'Growth Rate': 3, rate: 4 })).toBe(12);
    });

    test('unterminated quote → ok:false', () => {
      const r = parseEquation('"Growth Rate * 2', new Set(['Growth Rate']));
      expect(r.ok).toBe(false);
    });

    test('quoted name not in variableNames still rejected as unknown', () => {
      const r = parseEquation('"Not A Var"', new Set(['Growth Rate']));
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(/Not A Var/);
    });
  });
});

describe('evaluateEquation', () => {
  const p = (eq, vars = new Set()) => {
    const r = parseEquation(eq, vars);
    if (!r.ok) throw new Error(r.error);
    return r.ast;
  };

  test('arithmetic: 2+3=5', () => expect(evaluateEquation(p('2+3'), {})).toBe(5));
  test('arithmetic: 10/4=2.5', () => expect(evaluateEquation(p('10/4'), {})).toBe(2.5));
  test('arithmetic: 2^3=8', () => expect(evaluateEquation(p('2^3'), {})).toBe(8));
  test('unary minus: -5', () => expect(evaluateEquation(p('-5'), {})).toBe(-5));
  test('variable lookup: a*b = 12', () => expect(evaluateEquation(p('a*b', new Set(['a','b'])), { a:3, b:4 })).toBe(12));
  test('MAX(3,7) = 7', () => expect(evaluateEquation(p('MAX(3,7)'), {})).toBe(7));
  test('MIN(3,7) = 3', () => expect(evaluateEquation(p('MIN(3,7)'), {})).toBe(3));
  test('ABS(-4) = 4', () => expect(evaluateEquation(p('ABS(-4)'), {})).toBe(4));
  test('IF_THEN_ELSE(1, 10, 20) = 10', () => expect(evaluateEquation(p('IF_THEN_ELSE(1,10,20)'), {})).toBe(10));
  test('IF_THEN_ELSE(0, 10, 20) = 20', () => expect(evaluateEquation(p('IF_THEN_ELSE(0,10,20)'), {})).toBe(20));

  // Regression (CR-01): IF_THEN_ELSE used to evaluate BOTH branches
  // unconditionally, so the exact div-by-zero guard the '/' operator's own
  // error message recommends (IF_THEN_ELSE(denominator = 0, 0,
  // numerator / denominator)) still threw. IF_THEN_ELSE must evaluate only
  // its taken branch.
  describe('IF_THEN_ELSE is lazy — only the taken branch is evaluated', () => {
    test("the documented div-by-zero guard idiom doesn't throw when the guarded branch is skipped", () => {
      const ast = p('IF_THEN_ELSE(X = 0, 0, 1 / X)', new Set(['X']));
      expect(() => evaluateEquation(ast, { X: 0 })).not.toThrow();
      expect(evaluateEquation(ast, { X: 0 })).toBe(0);
    });

    test('the taken branch (the "then" side this time) still evaluates correctly', () => {
      const ast = p('IF_THEN_ELSE(X = 0, 0, 1 / X)', new Set(['X']));
      expect(evaluateEquation(ast, { X: 5 })).toBeCloseTo(0.2);
    });

    test('a division-by-zero in the NOT-taken branch never throws, regardless of which side it is on', () => {
      // Division on the "then" side this time (the first test above has it
      // on the "else" side) — condition is false when X=0, so '1 / X' is
      // the NOT-taken branch here.
      const thenGuarded = p('IF_THEN_ELSE(X <> 0, 1 / X, 0)', new Set(['X']));
      expect(evaluateEquation(thenGuarded, { X: 0 })).toBe(0);
    });

    test('SQRT of a negative value in the NOT-taken branch never throws', () => {
      const ast = p('IF_THEN_ELSE(X >= 0, SQRT(X), 0)', new Set(['X']));
      expect(() => evaluateEquation(ast, { X: -4 })).not.toThrow();
      expect(evaluateEquation(ast, { X: -4 })).toBe(0);
      expect(evaluateEquation(ast, { X: 4 })).toBe(2);
    });

    test('a 2-arg call is a parse error, not a silent 0', () => {
      const r = parseEquation('IF_THEN_ELSE(1, 10)', new Set());
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(/IF_THEN_ELSE takes 3 arguments but this call has 2/);
    });
  });
  describe('argument counts are checked when the equation is parsed', () => {
    const bad = (expr) => { const r = parseEquation(expr, new Set(['a', 'b', 'c'])); return r.ok ? null : r.error; };
    test('MAX and MIN take exactly two values and say how to compare more', () => {
      expect(bad('MAX(a, b, c)')).toMatch(/MAX takes 2 arguments but this call has 3.*MAX\(a, MAX\(b, c\)\)/);
      expect(bad('MIN(a, b, c)')).toMatch(/MIN takes 2 arguments but this call has 3/);
      expect(bad('MAX(a)')).toMatch(/MAX takes 2 arguments but this call has 1/);
      expect(bad('MAX(a, b)')).toBeNull();
    });
    test('ROUND takes one value, so ROUND(x, 2) is not silently ROUND(x)', () => {
      expect(bad('ROUND(a, 2)')).toMatch(/ROUND takes 1 argument but this call has 2.*ROUND\(x \* 100\) \/ 100/);
    });
    test('PULSE needs height, start and width', () => {
      expect(bad('PULSE(a, 3)')).toMatch(/PULSE takes 3 arguments/);
      expect(bad('PULSE(a, 3, 1)')).toBeNull();
    });
    test('the empty call is rejected where an argument is needed, and fine where none is', () => {
      expect(bad('ABS()')).toMatch(/ABS takes 1 argument but this call has 0/);
    });
    test('optional arguments still work', () => {
      for (const ok of ['RAMP(1, 2)', 'RAMP(1, 2, 5)', 'DELAY1(a, 2)', 'DELAY1(a, 2, b)', 'DELAY1I(a, 2, b)', 'SMOOTH3(a, 2, b)',
        'DELAY_N(a, 2, 4)', 'DELAY_N(a, 2, 4, b)', 'DATA(series)', 'DATA(series, a)', 'TREND(a, 2)', 'TREND(a, 2, b)',
        'SAMPLE_IF_TRUE(a, b)', 'SAMPLE_IF_TRUE(a, b, c)', 'NPV(a, b)']) {
        expect(bad(ok), ok).toBeNull();
      }
    });
    test('too many for a delay is rejected too', () => {
      expect(bad('DELAY1(a, 2, b, c)')).toMatch(/DELAY1 takes 2 to 3 arguments but this call has 4/);
    });
  });
  test('RAMP(2, 5) with TIME=8 → 6', () => expect(evaluateEquation(p('RAMP(2,5)'), { TIME: 8 })).toBeCloseTo(6));
  test('RAMP(2, 5) with TIME=3 → 0', () => expect(evaluateEquation(p('RAMP(2,5)'), { TIME: 3 })).toBe(0));
  test('RAMP(2, 5, 9) with TIME=7 rises between start and end', () => expect(evaluateEquation(p('RAMP(2,5,9)'), { TIME: 7 })).toBeCloseTo(4));
  test('RAMP(2, 5, 9) with TIME=9 is at its final value', () => expect(evaluateEquation(p('RAMP(2,5,9)'), { TIME: 9 })).toBeCloseTo(8));
  test('RAMP(2, 5, 9) holds its final value after end', () => expect(evaluateEquation(p('RAMP(2,5,9)'), { TIME: 12 })).toBeCloseTo(8));
  test('RAMP(0.5, 2026, 2028) at 2050 adds two years, not twenty-four', () => {
    expect(evaluateEquation(p('RAMP(0.5,2026,2028)'), { TIME: 2050 })).toBeCloseTo(1);
  });
  test('RAMP without an end keeps rising (end is optional)', () => {
    expect(evaluateEquation(p('RAMP(2,5)'), { TIME: 50 })).toBeCloseTo(90);
  });
  test('PULSE(10, 5, 2) with TIME=6 → 10', () => expect(evaluateEquation(p('PULSE(10,5,2)'), { TIME: 6 })).toBe(10));
  test('PULSE(10, 5, 2) with TIME=7.1 → 0', () => expect(evaluateEquation(p('PULSE(10,5,2)'), { TIME: 7.1 })).toBe(0));

  test('NORMAL without rng returns mean', () => {
    const r = parseEquation('NORMAL(5, 1)', new Set());
    expect(r.ok).toBe(true);
    expect(evaluateEquation(r.ast, {}, null)).toBe(5);
  });

  test('NORMAL with rng returns a number', () => {
    const rng = createPrng(42);
    const r = parseEquation('NORMAL(0, 1)', new Set());
    expect(r.ok).toBe(true);
    const v = evaluateEquation(r.ast, {}, rng);
    expect(typeof v).toBe('number');
  });

  test('LOOKUP(tableName, x) returns interpolated table value', () => {
    const r = parseEquation('LOOKUP(revenueTable, sales)', new Set(['revenueTable', 'sales']));
    const scope = {
      sales: 50,
      __tableFunctions: {
        revenueTable: { xyData: [{ x: 0, y: 0 }, { x: 100, y: 1000 }], interpolation: 'linear' },
      },
    };
    expect(evaluateEquation(r.ast, scope)).toBe(500);
  });

  test('LOOKUP with x outside table range clamps to boundary', () => {
    const r = parseEquation('LOOKUP(t, 150)', new Set(['t']));
    const scope = {
      __tableFunctions: {
        t: { xyData: [{ x: 0, y: 0 }, { x: 100, y: 1000 }], interpolation: 'linear' },
      },
    };
    expect(evaluateEquation(r.ast, scope)).toBe(1000);
  });

  test('LOOKUP with first arg not a Var throws', () => {
    const r = parseEquation('LOOKUP(1+2, x)', new Set(['x']));
    // Parse succeeds (1+2 is a valid expression), but eval should throw
    expect(() => evaluateEquation(r.ast, { x: 5, __tableFunctions: {} }))
      .toThrow(/first argument must be a table function name/);
  });

  test('LOOKUP with unknown table function throws', () => {
    const r = parseEquation('LOOKUP(bogus, 10)', new Set(['bogus']));
    const r2 = parseEquation('LOOKUP(bogus, 10)', new Set(['bogus']));
    expect(r2.ok).toBe(true);
    expect(() => evaluateEquation(r2.ast, { __tableFunctions: {} }))
      .toThrow(/unknown table function/);
  });

  test('LOOKUP(table, DATE) interpolates using the DATE scope variable — no engine special-casing needed', () => {
    const r = parseEquation('LOOKUP(seasonality, DATE)', new Set(['seasonality']));
    const scope = {
      DATE: 50,
      __tableFunctions: {
        seasonality: { xyData: [{ x: 0, y: 0 }, { x: 100, y: 1000 }], interpolation: 'linear' },
      },
    };
    expect(evaluateEquation(r.ast, scope)).toBe(500);
  });

  test('LOOKUP with discrete interpolation returns left step value', () => {
    const r = parseEquation('LOOKUP(t, 60)', new Set(['t']));
    const scope = {
      __tableFunctions: {
        t: { xyData: [{ x: 0, y: 100 }, { x: 50, y: 200 }, { x: 100, y: 300 }], interpolation: 'discrete' },
      },
    };
    expect(evaluateEquation(r.ast, scope)).toBe(200);
  });

  describe('comparison and logical operators', () => {
    test('5 < 10 = 1', () => expect(evaluateEquation(p('5 < 10'), {})).toBe(1));
    test('5 > 10 = 0', () => expect(evaluateEquation(p('5 > 10'), {})).toBe(0));
    test('5 <= 5 = 1', () => expect(evaluateEquation(p('5 <= 5'), {})).toBe(1));
    test('4 >= 5 = 0', () => expect(evaluateEquation(p('4 >= 5'), {})).toBe(0));
    test('5 = 5 = 1', () => expect(evaluateEquation(p('5 = 5'), {})).toBe(1));
    test('5 <> 5 = 0', () => expect(evaluateEquation(p('5 <> 5'), {})).toBe(0));
    test('5 <> 6 = 1', () => expect(evaluateEquation(p('5 <> 6'), {})).toBe(1));

    test('2 + 3 < 10 = 1 (comparison binds looser than +)', () =>
      expect(evaluateEquation(p('2 + 3 < 10'), {})).toBe(1));
    test('2 + 3 < 4 = 0 (comparison binds looser than +)', () =>
      expect(evaluateEquation(p('2 + 3 < 4'), {})).toBe(0));
    test('0 AND 0 OR 1 = 1 (AND binds tighter than OR)', () =>
      expect(evaluateEquation(p('0 AND 0 OR 1'), {})).toBe(1));
    test('NOT 0 AND 1 = 1 (NOT binds tighter than AND)', () =>
      expect(evaluateEquation(p('NOT 0 AND 1'), {})).toBe(1));

    test('NOT (1 < 2) = 0', () => expect(evaluateEquation(p('NOT (1 < 2)'), {})).toBe(0));
    test('NOT (2 < 1) = 1', () => expect(evaluateEquation(p('NOT (2 < 1)'), {})).toBe(1));

    test('comparison result usable arithmetically: (5 < 10) * 3 = 3', () =>
      expect(evaluateEquation(p('(5 < 10) * 3'), {})).toBe(3));

    test('thermostat-shaped: IF_THEN_ELSE(temp < setpoint, 1, 0)', () => {
      const ast = p('IF_THEN_ELSE(temp < setpoint, 1, 0)', new Set(['temp', 'setpoint']));
      expect(evaluateEquation(ast, { temp: 60, setpoint: 68 })).toBe(1);
    });

    test('non-chaining comparisons rejected: 1 < 2 < 3', () => {
      const r = parseEquation('1 < 2 < 3', new Set());
      expect(r.ok).toBe(false);
    });
  });

  describe('Phase 1 math functions', () => {
    test('SQRT(16) = 4', () => expect(evaluateEquation(p('SQRT(16)'), {})).toBe(4));
    test('SQRT(-1) is NaN (matches Math.sqrt, not a thrown error)', () =>
      expect(evaluateEquation(p('SQRT(-1)'), {})).toBeNaN());
    test('EXP(0) = 1', () => expect(evaluateEquation(p('EXP(0)'), {})).toBe(1));
    test('LN(EXP(1)) ≈ 1 (natural log)', () => expect(evaluateEquation(p('LN(EXP(1))'), {})).toBeCloseTo(1));
    test('LOG(100) = 2 (base 10)', () => expect(evaluateEquation(p('LOG(100)'), {})).toBeCloseTo(2));
    test('SIN(0) = 0', () => expect(evaluateEquation(p('SIN(0)'), {})).toBe(0));
    test('COS(0) = 1', () => expect(evaluateEquation(p('COS(0)'), {})).toBe(1));
    test('TAN(0) = 0', () => expect(evaluateEquation(p('TAN(0)'), {})).toBe(0));

    test('MODULO(7, 3) = 1', () => expect(evaluateEquation(p('MODULO(7,3)'), {})).toBe(1));
    test('MODULO always non-negative for a negative dividend (SD convention, unlike JS %)', () =>
      expect(evaluateEquation(p('MODULO(-1,3)'), {})).toBe(2));

    test('ROUND(2.5) = 3', () => expect(evaluateEquation(p('ROUND(2.5)'), {})).toBe(3));
    test('ROUND(2.4) = 2', () => expect(evaluateEquation(p('ROUND(2.4)'), {})).toBe(2));
    test('INTEGER(2.9) truncates toward zero = 2', () => expect(evaluateEquation(p('INTEGER(2.9)'), {})).toBe(2));
    test('INTEGER(-2.9) truncates toward zero = -2 (not -3)', () => expect(evaluateEquation(p('INTEGER(-2.9)'), {})).toBe(-2));

    test('XIDZ(10, 2, 99) = 5 (normal division)', () => expect(evaluateEquation(p('XIDZ(10,2,99)'), {})).toBe(5));
    test('XIDZ(10, 0, 99) = 99 (falls back on zero denominator)', () => expect(evaluateEquation(p('XIDZ(10,0,99)'), {})).toBe(99));
    test('ZIDZ(10, 2) = 5 (normal division)', () => expect(evaluateEquation(p('ZIDZ(10,2)'), {})).toBe(5));
    test('ZIDZ(10, 0) = 0 (falls back to 0, unlike a bare division which throws)', () => expect(evaluateEquation(p('ZIDZ(10,0)'), {})).toBe(0));
    test('ZIDZ never throws where a bare "/" would', () => {
      expect(() => evaluateEquation(p('10/0'), {})).toThrow(/Division by zero/);
      expect(() => evaluateEquation(p('ZIDZ(10,0)'), {})).not.toThrow();
    });

    test('PULSE_TRAIN(10, 5, 2, 10) fires during each width-wide window, TIME=6', () =>
      expect(evaluateEquation(p('PULSE_TRAIN(10,5,2,10)'), { TIME: 6 })).toBe(10));
    test('PULSE_TRAIN is 0 between pulses, TIME=8', () =>
      expect(evaluateEquation(p('PULSE_TRAIN(10,5,2,10)'), { TIME: 8 })).toBe(0));
    test('PULSE_TRAIN fires again on the second cycle, TIME=15', () =>
      expect(evaluateEquation(p('PULSE_TRAIN(10,5,2,10)'), { TIME: 15 })).toBe(10));
    test('PULSE_TRAIN is silent before it starts, TIME=1', () =>
      expect(evaluateEquation(p('PULSE_TRAIN(10,5,2,10)'), { TIME: 1 })).toBe(0));

    test('INITIAL(x) returns a sentinel object, not a plain number — the integrator resolves it', () => {
      const r = evaluateEquation(p('INITIAL(x)', new Set(['x'])), { x: 42 });
      expect(r).toEqual({ __initialRef: true, value: 42 });
    });

    test('SMOOTH3(x, 3) also returns a delay sentinel — same family as DELAY3, resolved by the integrator', () => {
      const r = evaluateEquation(p('SMOOTH3(x, 3)', new Set(['x'])), { x: 10 });
      expect(r).toMatchObject({ __delayRef: true, fnName: 'SMOOTH3', args: [10, 3] });
    });

    test('3 + INITIAL(x) with a resolver resolves in place instead of leaking the sentinel into arithmetic', () => {
      // 3A (CR-07): the resolver now receives a lazy THUNK, not an
      // eagerly-evaluated value — the integrator invokes it only on first
      // capture, so a first-evaluation error propagates and a
      // later-in-the-run error can't abort an already-captured INITIAL.
      const resolvers = {
        resolveInitial: (getFresh) => {
          expect(typeof getFresh).toBe('function');
          expect(getFresh()).toBe(42);
          return 100;
        },
      };
      const r = evaluateEquation(p('3 + INITIAL(x)', new Set(['x'])), { x: 42 }, null, resolvers);
      expect(r).toBe(103);
    });
  });
});

describe('getReferencedVariables', () => {
  test('returns all variable names in equation', () => {
    const r = parseEquation('a + b * c', new Set(['a','b','c']));
    const refs = getReferencedVariables(r.ast);
    expect(refs.has('a')).toBe(true);
    expect(refs.has('b')).toBe(true);
    expect(refs.has('c')).toBe(true);
  });

  test('does not include function names', () => {
    const r = parseEquation('MAX(a, 5)', new Set(['a']));
    const refs = getReferencedVariables(r.ast);
    expect(refs.has('MAX')).toBe(false);
    expect(refs.has('a')).toBe(true);
  });

  test('comparison operator: temperature < setpoint', () => {
    const r = parseEquation('temperature < setpoint', new Set(['temperature', 'setpoint']));
    expect(getReferencedVariables(r.ast)).toEqual(new Set(['temperature', 'setpoint']));
  });

  test('mixed comparison/logical: a < b AND NOT (c > d)', () => {
    const r = parseEquation('a < b AND NOT (c > d)', new Set(['a', 'b', 'c', 'd']));
    expect(getReferencedVariables(r.ast)).toEqual(new Set(['a', 'b', 'c', 'd']));
  });

  test('includes a LOOKUP call\'s table-name argument, unlike getComputeDependencies', () => {
    const r = parseEquation('LOOKUP(curve, driver)', new Set(['curve', 'driver']));
    const refs = getReferencedVariables(r.ast);
    expect(refs.has('curve')).toBe(true);
    expect(refs.has('driver')).toBe(true);
  });
});

describe('getComputeDependencies', () => {
  // Regression: LOOKUP(tableName, x) reads the table function's static data
  // directly (never its own auto-computed scope value), so — unlike every
  // other reference — the tableName argument creates no "must be computed
  // first" dependency. integrator.js's topologicalSort uses this (not the
  // more general getReferencedVariables) to build its ordering graph;
  // getting this wrong manufactures false circular-dependency errors.
  test("excludes a LOOKUP call's table-name argument but includes its x argument", () => {
    const r = parseEquation('LOOKUP(curve, driver) + 1', new Set(['curve', 'driver']));
    const deps = getComputeDependencies(r.ast);
    expect(deps.has('curve')).toBe(false);
    expect(deps.has('driver')).toBe(true);
  });

  test('a bare (non-LOOKUP) reference to the same name is still included', () => {
    const r = parseEquation('curve * 2', new Set(['curve']));
    expect(getComputeDependencies(r.ast).has('curve')).toBe(true);
  });

  test('nested LOOKUP table-name arguments are excluded even inside a larger expression', () => {
    const r = parseEquation('LOOKUP(a, 1) + LOOKUP(b, 2)', new Set(['a', 'b']));
    const deps = getComputeDependencies(r.ast);
    expect(deps.has('a')).toBe(false);
    expect(deps.has('b')).toBe(false);
  });
});

describe('findIdentifierSpans', () => {
  test('finds a single bare reference and its exact offsets', () => {
    const spans = findIdentifierSpans('disposal * 2', 'disposal');
    expect(spans).toEqual([{ start: 0, end: 8 }]);
    expect('disposal * 2'.slice(0, 8)).toBe('disposal');
  });

  test('does not match a name that is only a substring of a longer identifier', () => {
    expect(findIdentifierSpans('disposal_rate * 2', 'disposal')).toEqual([]);
    expect(findIdentifierSpans('a_disposal * 2', 'disposal')).toEqual([]);
  });

  test('finds every occurrence, including repeats', () => {
    const spans = findIdentifierSpans('a + a * 2', 'a');
    expect(spans.length).toBe(2);
    expect(spans[0].start).toBe(0);
    expect(spans[1].start).toBe(4);
  });

  test('finds a quoted identifier, span includes the quotes', () => {
    const expr = '"Growth Rate" * 2';
    const spans = findIdentifierSpans(expr, 'Growth Rate');
    expect(spans).toEqual([{ start: 0, end: 13 }]);
    expect(expr.slice(0, 13)).toBe('"Growth Rate"');
  });

  test('finds a reference inside LOOKUP(...)', () => {
    const spans = findIdentifierSpans('LOOKUP(price_curve, x)', 'price_curve');
    expect(spans).toEqual([{ start: 7, end: 18 }]);
  });

  test('a function name is not itself an IDENT token match risk for a same-named variable (MAX vs a var called MAX is nonsensical but the mechanism only matches IDENT tokens by value, function-call-ness is irrelevant here)', () => {
    expect(findIdentifierSpans('MAX(a, b)', 'MAX').length).toBe(1); // still an IDENT token
  });

  test('unparseable text yields no spans rather than throwing', () => {
    expect(() => findIdentifierSpans('a + + +', 'a')).not.toThrow();
    expect(findIdentifierSpans('a $ b', 'a')).toEqual([]);
  });

  test('empty/null inputs yield no spans', () => {
    expect(findIdentifierSpans('', 'a')).toEqual([]);
    expect(findIdentifierSpans(null, 'a')).toEqual([]);
    expect(findIdentifierSpans('a + b', '')).toEqual([]);
  });
});

describe('renameIdentifierInEquation', () => {
  test('renames a single bare reference', () => {
    expect(renameIdentifierInEquation('disposal * 2', 'disposal', 'disposal_rate')).toBe('disposal_rate * 2');
  });

  test('renames every occurrence', () => {
    expect(renameIdentifierInEquation('a + a * 2', 'a', 'b')).toBe('b + b * 2');
  });

  test('leaves a substring-only identifier untouched', () => {
    expect(renameIdentifierInEquation('disposal_rate * 2', 'disposal', 'x')).toBe('disposal_rate * 2');
  });

  test('leaves everything else — spacing, other identifiers, numbers — byte-for-byte untouched', () => {
    expect(renameIdentifierInEquation('  a   +   b  ', 'a', 'zz')).toBe('  zz   +   b  ');
  });

  test('quotes the new name when it is not a valid bare identifier', () => {
    expect(renameIdentifierInEquation('disposal * 2', 'disposal', 'Disposal Rate')).toBe('"Disposal Rate" * 2');
  });

  test('un-quotes when the new name no longer needs quoting, regardless of old quoting', () => {
    expect(renameIdentifierInEquation('"Growth Rate" * 2', 'Growth Rate', 'growth_rate')).toBe('growth_rate * 2');
  });

  test('renames inside LOOKUP(...) — a table-function rename must propagate there too', () => {
    expect(renameIdentifierInEquation('LOOKUP(price_curve, x)', 'price_curve', 'pricing_curve')).toBe('LOOKUP(pricing_curve, x)');
  });

  test('a name that does not appear is a true no-op (same string)', () => {
    const expr = 'b * 2';
    expect(renameIdentifierInEquation(expr, 'a', 'z')).toBe(expr);
  });

  test('renamed equation still parses and evaluates correctly', () => {
    const renamed = renameIdentifierInEquation('disposal * 2 + disposal', 'disposal', 'd2');
    const r = parseEquation(renamed, new Set(['d2']));
    expect(r.ok).toBe(true);
    expect(evaluateEquation(r.ast, { d2: 5 })).toBe(15);
  });
});

describe('BARE_IDENT_RE', () => {
  test('accepts plain identifiers', () => {
    expect(BARE_IDENT_RE.test('disposal_rate')).toBe(true);
    expect(BARE_IDENT_RE.test('_x1')).toBe(true);
  });

  test('rejects names needing quoting', () => {
    expect(BARE_IDENT_RE.test('Growth Rate')).toBe(false);
    expect(BARE_IDENT_RE.test('1x')).toBe(false);
    expect(BARE_IDENT_RE.test('')).toBe(false);
  });
});

// 3A (CR-05): the number tokeniser used to collect digits+dots greedily and
// parseFloat the result — '1.2.3' silently became 1.2 in a running model —
// and rejected scientific notation outright ('1e-7' was a parse error, which
// applyOverrides could emit via String(1e-7), failing Monte Carlo runs
// whose sampled values were very small — CR-06).
describe('tokeniser — scientific notation and malformed numbers (CR-05/06)', () => {
  test('multi-dot numbers are a parse error, not a silent truncation', () => {
    const r = parseEquation('1.2.3');
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/more than one decimal point/);
  });

  test('plain scientific notation parses and evaluates', () => {
    expect(evaluateEquation(parseEquation('1e5').ast, {})).toBe(100000);
    expect(evaluateEquation(parseEquation('2.5e2').ast, {})).toBe(250);
  });

  test('signed exponents parse (the String(1e-7) shape applyOverrides emits)', () => {
    expect(evaluateEquation(parseEquation('1e-7').ast, {})).toBeCloseTo(1e-7, 15);
    expect(evaluateEquation(parseEquation('3E+4').ast, {})).toBe(30000);
  });

  test('exponent notation composes inside expressions', () => {
    expect(evaluateEquation(parseEquation('2e3 + 1').ast, {})).toBe(2001);
  });

  test("a bare 'e' after a number is NOT swallowed — '2e' stays a parse error", () => {
    expect(parseEquation('2e').ok).toBe(false);
  });

  test('decimals without exponents still work exactly as before', () => {
    expect(evaluateEquation(parseEquation('0.5 + .25').ast, {})).toBe(0.75);
  });
});
