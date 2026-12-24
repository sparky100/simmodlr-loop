// Vensim/Stella dialect -> Loop equation-syntax translator, for XMILE import
// robustness (Phase 4 of the engine-expansion plan). Pure — no React/DOM/
// Supabase, runs in browser, Worker, and Node, same as xmile.js.
//
// translateXmileEquation(eqnText, warnings, vendor) -> transformed text.
// Never throws: on any failure it pushes a warning describing what couldn't
// be translated and returns the ORIGINAL text unchanged, so xmile.js's
// existing "import, then validate/parse normally" flow surfaces a clear
// parse error to the user later rather than this file silently discarding
// content or guessing wrong.
//
// Scope (core, locked with the user before implementation):
//  - IF ... THEN ... ELSE ... infix syntax -> IF_THEN_ELSE(cond, then, else)
//    — real recursive-descent parsing (this file's own tokenizer/parser
//    below), nesting-safe, NOT a regex transform.
//  - :AND: / :OR: / :NOT: (Vensim's colon-wrapped logical operators) -> bare
//    AND / OR / NOT (Loop's own keyword operators).
//  - Function-name (and TIME/DATE) case normalization — Vensim/Stella don't
//    enforce Loop's all-caps convention. Ordinary variable names are NEVER
//    case-folded (only identifiers matching a known built-in, case-
//    insensitively).
//  - PULSE argument remapping — vendor-aware, but only for the one mapping
//    this file has real confidence about (Vensim's 2-argument
//    PULSE(start, duration), implicit height 1). Every other vendor, and
//    every other argument count, degrades to a warning rather than a guess
//    — see the PULSE handling below for why.
//  - RANDOM UNIFORM(min, max, seed) / RANDOM NORMAL(min, max, mean, stdev,
//    seed) (4H/FN-20) — Vensim's two-word RANDOM function names, remapped
//    to Loop's own UNIFORM/NORMAL builtins with a warning about what got
//    dropped (the seed always; RANDOM NORMAL's [min, max] clamp too, since
//    Loop's NORMAL has none). See remapRandomArgs below.
//  - Vensim's WITH LOOKUP(input, ((x,y),…)) inline-table syntax (4H/FN-20)
//    — synthesizes a real table-function object, via the separate opt-in
//    translateEquationWithTables() below (translateXmileEquation itself
//    still leaves it untouched — see that function's own comment for why).
//
// Explicitly NOT attempted (real, remaining gaps, not silently dropped):
//  - the space-separated "IF THEN ELSE(cond, then, else)" FUNCTION-CALL
//    variant some Vensim versions also accept alongside the infix form used
//    here — only the infix form is handled.
//  - any vendor's PULSE/PULSE TRAIN semantics beyond the one case above.
//  - RANDOM POISSON/RANDOM EXPONENTIAL/RANDOM... beyond UNIFORM/NORMAL —
//    left unchanged with a warning, same "only well-documented cases"
//    restraint as PULSE.

import { FUNCTION_CATALOG, BARE_IDENT_RE, FN_ALIASES } from './equations.js';
import { canonicalXmileName } from './xmileNames.js';

const CANONICAL_FN_BY_UPPER = new Map(FUNCTION_CATALOG.map(f => [f.name, f.name])); // already uppercase keys
const FN_ALIAS_BY_UPPER = FN_ALIASES;
const KEYWORDS = new Set(['IF', 'THEN', 'ELSE', 'AND', 'OR', 'NOT']);

// ── Tokeniser ─────────────────────────────────────────────────────────────
// A superset of equations.js's own tokenizer: same core token set, plus
// recognition of Vensim's `:AND:`/`:OR:`/`:NOT:` colon-wrapped operators
// (normalized here into plain IDENT tokens with the bare keyword value, so
// the parser below never needs to special-case the colon spelling — see
// TT.IDENT handling in parseAnd/parseOr/parseNot).
const TT = {
  NUM: 'NUM', IDENT: 'IDENT', COMPARE: 'COMPARE',
  PLUS: '+', MINUS: '-', STAR: '*', SLASH: '/', CARET: '^',
  LPAREN: '(', RPAREN: ')', COMMA: ',',
  LBRACKET: '[', RBRACKET: ']', BANG: '!', EOF: 'EOF',
};

// XMILE equations may carry {curly-brace comments} (Stella writes
// "{Enter equation…}" placeholders this way). They are not part of the
// expression; strip them, and note it so the caller re-serializes.
function stripComments(src, state) {
  if (!src.includes('{')) return src;
  const out = src.replace(/\{[^}]*\}/g, ' ');
  if (out !== src) state.transformed = true;
  return out;
}

function tokenise(src, state) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (' \t\r\n'.includes(c)) { i++; continue; }

    if ((c >= '0' && c <= '9') || c === '.') {
      let s = '';
      while (i < src.length && ((src[i] >= '0' && src[i] <= '9') || src[i] === '.' || src[i] === 'e' || src[i] === 'E'
        || ((src[i] === '+' || src[i] === '-') && (src[i - 1] === 'e' || src[i - 1] === 'E')))) s += src[i++];
      const v = parseFloat(s);
      if (isNaN(v)) throw new Error(`'${s}' isn't a valid number.`);
      // A literal written with an 'e'/'E' exponent (this tokenizer accepts
      // it; Loop's own tokenizer — equations.js — has no exponent support
      // at all) is NOT valid Loop syntax as given, regardless of whether it
      // happens to print back the same way — must force re-serialization
      // through formatNumber() even if nothing else in the equation needed
      // translating.
      if (/e/i.test(s)) state.transformed = true;
      tokens.push({ type: TT.NUM, value: v });
      continue;
    }

    if (c === '"') {
      let s = '';
      i++;
      while (i < src.length && src[i] !== '"') s += src[i++];
      if (i >= src.length) throw new Error(`Quoted name "${s}" is missing its closing quote.`);
      i++;
      tokens.push({ type: TT.IDENT, value: s, quoted: true });
      continue;
    }

    // Vensim's :AND: / :OR: / :NOT: — a colon, an identifier, a colon.
    if (c === ':') {
      let j = i + 1;
      let s = '';
      while (j < src.length && /[A-Za-z]/.test(src[j])) s += src[j++];
      if (src[j] === ':' && s.length > 0) {
        const upper = s.toUpperCase();
        if (upper === 'AND' || upper === 'OR' || upper === 'NOT') {
          tokens.push({ type: TT.IDENT, value: upper });
          state.transformed = true; // ':AND:' etc. is never valid Loop syntax as-is
          i = j + 1;
          continue;
        }
      }
      throw new Error(`Unrecognised ':${s}:'-style operator.`);
    }

    if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c === '_') {
      let s = '';
      while (i < src.length && (
        (src[i] >= 'A' && src[i] <= 'Z') || (src[i] >= 'a' && src[i] <= 'z') ||
        (src[i] >= '0' && src[i] <= '9') || src[i] === '_'
      )) {
        s += src[i++];
        // XMILE module references, module.variable, are one name.
        if (state.xmile && src[i] === '.' && /[A-Za-z_]/.test(src[i + 1] || '')) s += src[i++];
      }
      tokens.push({ type: TT.IDENT, value: s });
      continue;
    }

    if ('+-*/^(),[]!'.includes(c)) {
      tokens.push({ type: c, value: c });
      i++;
      continue;
    }

    if (c === '≠' || c === '≤' || c === '≥') {
      tokens.push({ type: TT.COMPARE, value: c === '≠' ? '<>' : c === '≤' ? '<=' : '>=' });
      state.transformed = true;
      i++;
      continue;
    }

    if (c === '<' || c === '>' || c === '=') {
      let s = c;
      i++;
      if (c === '<' && src[i] === '=') { s = '<='; i++; }
      else if (c === '<' && src[i] === '>') { s = '<>'; i++; }
      else if (c === '>' && src[i] === '=') { s = '>='; i++; }
      else if (c === '=' && src[i] === '=') { s = '='; i++; state.transformed = true; }
      tokens.push({ type: TT.COMPARE, value: s });
      continue;
    }

    throw new Error(`'${c}' isn't a recognised character.`);
  }
  tokens.push({ type: TT.EOF, value: '' });
  return tokens;
}

// ── Parser ────────────────────────────────────────────────────────────────
// Grammar mirrors equations.js's own operator-precedence climb, extended
// with an `ifExpr` production at the base level (an IF...THEN...ELSE
// produces one value, just like a number or a function call, and can nest
// anywhere a value is expected — condition/then/else are each a full
// expression, matching Vensim's own semantics). `state.transformed` is set
// whenever something actually changes relative to the source text — the
// caller uses it to decide whether re-serializing is even necessary, which
// is what gives files with no dialect markers a guaranteed byte-identical
// no-op rather than a merely-equivalent rewrite.
function createParser(tokens, state) {
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];
  function expect(type) {
    const t = next();
    if (t.type !== type) throw new Error(`Expected '${type}' but found '${t.value || t.type}'.`);
    return t;
  }
  function identIs(word) {
    return peek().type === TT.IDENT && !peek().quoted && peek().value.toUpperCase() === word;
  }

  // Vensim WITH LOOKUP's second argument: a literal, parenthesized,
  // comma-separated list of (x, y) NUMBER pairs — not general expressions
  // (Vensim itself only allows literal numbers here), so this is a small
  // dedicated grammar rather than reusing parseOr for the pair contents.
  function parseLookupPairs() {
    function parseSignedNum() {
      const neg = peek().type === TT.MINUS;
      if (neg) next();
      const tok = expect(TT.NUM);
      return neg ? -tok.value : tok.value;
    }
    function parsePair() {
      expect(TT.LPAREN);
      const x = parseSignedNum();
      expect(TT.COMMA);
      const y = parseSignedNum();
      expect(TT.RPAREN);
      return { x, y };
    }
    expect(TT.LPAREN);
    const pairs = [parsePair()];
    while (peek().type === TT.COMMA) { next(); pairs.push(parsePair()); }
    expect(TT.RPAREN);
    return pairs;
  }

  // One subscript position: an element or dimension name, a number,
  // `*` (every element) or `Dim!` (Loop's whole-dimension marker).
  function parseIndex() {
    const t = next();
    if (t.type === TT.STAR) return '*';
    if (t.type === TT.NUM) return String(t.value);
    if (t.type !== TT.IDENT) throw new Error(`Expected a subscript but found '${t.value || t.type}'.`);
    if (peek().type === TT.BANG) { next(); return `${t.value}!`; }
    return state.xmile?.resolveElement ? state.xmile.resolveElement(t.value, state) : t.value;
  }
  function resolveVar(rawName, quoted) {
    if (!state.xmile) return rawName;
    const resolved = state.xmile.resolveName(rawName, quoted);
    if (resolved == null) { state.xmile.unresolved(rawName); return rawName; }
    if (resolved !== rawName) state.transformed = true;
    return resolved;
  }

  function parseOr() {
    let left = parseAnd();
    while (identIs('OR')) { next(); left = { type: 'BinOp', op: 'OR', left, right: parseAnd() }; }
    return left;
  }
  function parseAnd() {
    let left = parseNot();
    while (identIs('AND')) { next(); left = { type: 'BinOp', op: 'AND', left, right: parseNot() }; }
    return left;
  }
  function parseNot() {
    if (identIs('NOT')) { next(); return { type: 'Not', operand: parseNot() }; }
    return parseComparison();
  }
  function parseComparison() {
    const left = parseExpression();
    if (peek().type === TT.COMPARE) { const op = next().value; return { type: 'BinOp', op, left, right: parseExpression() }; }
    return left;
  }
  function parseExpression() {
    let left = parseTerm();
    while (peek().type === TT.PLUS || peek().type === TT.MINUS) { const op = next().value; left = { type: 'BinOp', op, left, right: parseTerm() }; }
    return left;
  }
  function parseTerm() {
    let left = parsePower();
    for (;;) {
      if (peek().type === TT.STAR || peek().type === TT.SLASH) { const op = next().value; left = { type: 'BinOp', op, left, right: parsePower() }; continue; }
      // XMILE's infix `a MOD b` (same precedence as * and /). In operand
      // position MOD can only be the MOD(a, b) function, so seeing it
      // here, right after a complete operand, means the infix operator.
      if (identIs('MOD')) {
        next();
        state.transformed = true;
        const right = parsePower();
        left = state.xmile ? mapXmileCall('MOD', [left, right], state) : { type: 'Call', name: 'MODULO', args: [left, right] };
        continue;
      }
      return left;
    }
  }
  // XMILE (like ordinary maths) binds ^ tighter than unary minus: -2^2 is
  // -4. Loop's own grammar reads it as (-2)^2, so a non-Loop file is read
  // the XMILE way and re-written with explicit brackets.
  function parseSignedPower() {
    if (peek().type === TT.MINUS) {
      next();
      const operand = parseSignedPower();
      if (operand.type === 'BinOp' && operand.op === '^') state.transformed = true;
      return { type: 'Unary', op: '-', operand };
    }
    if (peek().type === TT.PLUS) { next(); state.transformed = true; return parseSignedPower(); }
    const base = parseBase();
    if (peek().type === TT.CARET) { next(); return { type: 'BinOp', op: '^', left: base, right: parseSignedPower() }; }
    return base;
  }
  function parsePower() {
    if (state.xmile && state.xmile.vendorKind !== 'loop') return parseSignedPower();
    const base = parseUnary();
    if (peek().type === TT.CARET) { next(); return { type: 'BinOp', op: '^', left: base, right: parsePower() }; }
    return base;
  }
  function parseUnary() {
    if (peek().type === TT.MINUS) { next(); return { type: 'Unary', op: '-', operand: parseUnary() }; }
    // Unary plus (`+.72`) is valid XMILE but not Loop syntax: drop it.
    if (peek().type === TT.PLUS) { next(); state.transformed = true; return parseUnary(); }
    return parseBase();
  }

  function parseBase() {
    const t = peek();

    if (t.type === TT.NUM) { next(); return { type: 'Num', value: t.value }; }

    if (t.type === TT.LPAREN) { next(); const e = parseOr(); expect(TT.RPAREN); return e; }

    if (t.type === TT.IDENT) {
      if (identIs('IF')) {
        next();
        const cond = parseOr();
        if (!identIs('THEN')) throw new Error("Expected 'THEN' after IF condition.");
        next();
        const thenVal = parseOr();
        if (!identIs('ELSE')) throw new Error("Expected 'ELSE' after IF...THEN value.");
        next();
        const elseVal = parseOr();
        state.transformed = true;
        return { type: 'Call', name: 'IF_THEN_ELSE', args: [cond, thenVal, elseVal] };
      }

      // 4H (FN-20): Vensim's WITH LOOKUP(input, ((x1,y1),(x2,y2),…)) inline
      // table syntax — the one gap this file's own header used to call
      // "Explicitly NOT attempted" (synthesizing a whole new table-function
      // object is a bigger step than a syntax rewrite). Only fires when the
      // caller opted in via `state.tables` (translateEquationWithTables,
      // below) — an ordinary translateXmileEquation call still leaves this
      // construct untouched (falls through to the generic identifier path,
      // then a parse error, same as before this PR), since XMILE's own
      // <eqn> text realistically never carries raw Vensim WITH LOOKUP
      // syntax (a proper XMILE export already converts it to <gf>) — this
      // is a `.mdl`-import-specific need, wired up in mdlImport.js.
      if (identIs('WITH') && state.tables) {
        const withLookahead = tokens[pos + 1];
        if (withLookahead && withLookahead.type === TT.IDENT && !withLookahead.quoted && withLookahead.value.toUpperCase() === 'LOOKUP') {
          next(); next(); // consume 'WITH' and 'LOOKUP'
          expect(TT.LPAREN);
          const inputExpr = parseOr();
          expect(TT.COMMA);
          const xyData = parseLookupPairs();
          expect(TT.RPAREN);
          state.transformed = true;
          const tableName = state.makeTableName ? state.makeTableName() : `LookupTable${state.tables.length + 1}`;
          state.tables.push({ name: tableName, xyData });
          return { type: 'Call', name: 'LOOKUP', args: [{ type: 'Var', name: tableName }, inputExpr] };
        }
      }

      // 4H (FN-20): Vensim's RANDOM UNIFORM(...)/RANDOM NORMAL(...) — a
      // SPACE-separated two-word function name, not a single identifier,
      // so it needs its own two-token lookahead rather than falling
      // through to the generic single-name Call handling below. Only
      // UNIFORM and NORMAL are remapped with real confidence (see
      // remapRandomArgs) — the same "one well-documented case, everything
      // else left alone and flagged" restraint PULSE already uses;
      // "RANDOM" not followed by one of those two words falls through to
      // the ordinary identifier path unchanged (surfaces as a parse error
      // later if it genuinely isn't valid Loop syntax, same as any other
      // untranslatable construct).
      if (identIs('RANDOM')) {
        const lookahead = tokens[pos + 1];
        const kind = (lookahead && lookahead.type === TT.IDENT && !lookahead.quoted) ? lookahead.value.toUpperCase() : null;
        if (kind === 'UNIFORM' || kind === 'NORMAL') {
          next(); next(); // consume 'RANDOM' and 'UNIFORM'/'NORMAL'
          expect(TT.LPAREN);
          const args = [];
          if (peek().type !== TT.RPAREN) {
            args.push(parseOr());
            while (peek().type === TT.COMMA) { next(); args.push(parseOr()); }
          }
          expect(TT.RPAREN);
          state.transformed = true;
          return remapRandomArgs(kind, args, state);
        }
        // ADR-049: Vensim's RANDOM PINK NOISE(mean, sd, correlation time,
        // seed) is Loop's PINK_NOISE(mean, sd, correlation time); the seed
        // goes, as for the other RANDOM forms.
        const third = tokens[pos + 2];
        if (kind === 'PINK' && third && third.type === TT.IDENT && !third.quoted && third.value.toUpperCase() === 'NOISE') {
          next(); next(); next(); // 'RANDOM' 'PINK' 'NOISE'
          expect(TT.LPAREN);
          const args = [];
          if (peek().type !== TT.RPAREN) {
            args.push(parseOr());
            while (peek().type === TT.COMMA) { next(); args.push(parseOr()); }
          }
          expect(TT.RPAREN);
          if (args.length !== 3 && args.length !== 4) throw new Error(`RANDOM PINK NOISE: expected 4 arguments (mean, sd, correlation time, seed), found ${args.length}.`);
          if (args.length === 4) state.warnings.push('RANDOM PINK NOISE(mean, sd, correlation time, seed) rewritten as PINK_NOISE(mean, sd, correlation time) — Loop seeds an entire run, not one call, so the seed argument was dropped.');
          state.transformed = true;
          return { type: 'Call', name: 'PINK_NOISE', args: args.slice(0, 3) };
        }
      }

      next();
      let rawName = t.value;

      // Vensim-style function or macro names with spaces ("EXPRESSION
      // MACRO(…)"): bare words running up to a '(' are one name.
      if (state.xmile && !t.quoted && peek().type === TT.IDENT) {
        let j = pos;
        const words = [rawName];
        while (tokens[j].type === TT.IDENT && !tokens[j].quoted) { words.push(tokens[j].value); j++; }
        if (tokens[j].type === TT.LPAREN && !words.some(w => KEYWORDS.has(w.toUpperCase()))) {
          rawName = words.join(' ');
          pos = j;
        }
      }

      if (peek().type === TT.LPAREN) {
        next();
        const args = [];
        if (peek().type !== TT.RPAREN) {
          args.push(parseOr());
          while (peek().type === TT.COMMA) { next(); args.push(parseOr()); }
        }
        expect(TT.RPAREN);
        if (state.xmile) return mapXmileCall(rawName, args, state);
        const canonical = CANONICAL_FN_BY_UPPER.get(rawName.toUpperCase());
        let name = canonical || rawName;
        if (canonical && canonical !== rawName) state.transformed = true;
        if (name === 'PULSE') {
          const remapped = remapPulseArgs(args, state);
          return { type: 'Call', name, args: remapped };
        }
        return { type: 'Call', name, args };
      }

      if (peek().type === TT.LBRACKET) {
        next();
        const indices = [parseIndex()];
        while (peek().type === TT.COMMA) { next(); indices.push(parseIndex()); }
        expect(TT.RBRACKET);
        return { type: 'IndexedVar', name: resolveVar(rawName, t.quoted), indices };
      }

      const upper = rawName.toUpperCase();
      if (state.xmile) {
        const resolved = state.xmile.resolveName(rawName, t.quoted);
        if (resolved != null) { if (resolved !== rawName) state.transformed = true; return { type: 'Var', name: resolved }; }
        const builtin = !t.quoted && xmileBuiltinValue(upper, state);
        if (builtin) { state.transformed = true; return builtin; }
      }
      if (!t.quoted && (upper === 'TIME' || upper === 'DATE')) {
        if (upper !== rawName) state.transformed = true;
        return { type: 'Var', name: upper };
      }
      if (state.xmile) state.xmile.unresolved(rawName);
      return { type: 'Var', name: rawName };
    }

    throw new Error(`Expected a number, a name, or '(' but found '${t.value || t.type}'.`);
  }

  return { parseOr, getPos: () => pos };
}

// ── XMILE import: function names and built-in constants ─────────────────
// Used only when the caller passes xmile options (xmile.js does). Maps the
// XMILE v1.0 standard library, plus the Stella and Vensim spellings that
// appear in real files, to Loop's own functions. Every rewrite that
// changes meaning or drops an argument is reported through
// state.xmile.note(kind, key, message), which xmile.js turns into the
// import report; a plain rename (SMTH1 -> SMOOTH) is reported once per
// function, not once per equation.

const num = (value) => ({ type: 'Num', value });
const call = (name, args) => ({ type: 'Call', name, args });
const bin = (op, left, right) => ({ type: 'BinOp', op, left, right });

// XMILE name -> Loop name, for calls whose arguments line up one-for-one.
const XMILE_RENAMES = {
  SMTH1: 'SMOOTH', SMTH3: 'SMOOTH3', INIT: 'INITIAL', MOD: 'MODULO',
  LOG10: 'LOG', INT: 'FLOOR', EXPRND: 'EXPONENTIAL',
  ARCSIN: 'ARCSIN', ARCCOS: 'ARCCOS', ARCTAN: 'ARCTAN',
  ASIN: 'ARCSIN', ACOS: 'ARCCOS', ATAN: 'ARCTAN',
  INTEGER: 'INTEGER', MODULO: 'MODULO',
};

// Bare XMILE built-ins that are not variables: replaced by their value.
// A model variable of the same name always wins (resolveName runs first).
function xmileBuiltinValue(upper, state) {
  const specs = state.xmile.simSpecs || {};
  if (upper === 'PI') return num(Math.PI);
  if (upper === 'DT' && Number.isFinite(specs.dt)) { state.xmile.note('changed', 'builtin:DT', `DT was replaced by its value, ${specs.dt}, since Loop equations cannot read the time step.`); return num(specs.dt); }
  if ((upper === 'STARTTIME' || upper === 'INITIAL_TIME') && Number.isFinite(specs.start)) { state.xmile.note('changed', `builtin:${upper}`, `${upper} was replaced by the start time, ${specs.start}.`); return num(specs.start); }
  if ((upper === 'STOPTIME' || upper === 'FINAL_TIME') && Number.isFinite(specs.stop)) { state.xmile.note('changed', `builtin:${upper}`, `${upper} was replaced by the stop time, ${specs.stop}.`); return num(specs.stop); }
  if (upper === 'INF') return num(1e300);
  return null;
}

// x[*] (every element) -> x, Loop's whole-array argument form.
function wholeArray(node) {
  if (node?.type === 'IndexedVar' && node.indices.every(i => i === '*')) return { type: 'Var', name: node.name };
  return node;
}

function mapXmileCall(rawName, args, state) {
  const x = state.xmile;
  state.transformed = true;
  const upper = rawName.toUpperCase().replace(/\s+/g, '_');

  const macro = x.macro ? x.macro(rawName) : null;
  if (macro) return expandMacro(macro, args, state);

  // A graphical function applied to an expression: effect(x) -> LOOKUP(effect, x).
  const table = x.resolveTable ? x.resolveTable(rawName) : null;
  if (table && args.length === 1) {
    return call('LOOKUP', [{ type: 'Var', name: table }, args[0]]);
  }

  const renamed = (loopName, extra = '') => {
    if (loopName !== upper) x.note('changed', `fn:${upper}`, `${upper} was imported as Loop's ${loopName}.${extra}`);
    return call(loopName, args);
  };
  const dropTail = (loopName, keep, what) => {
    if (args.length > keep) x.note('review', `fn:${upper}:${args.length}`, `${upper}: Loop's ${loopName} takes ${keep} argument(s), so the ${what} was dropped. Please check the result.`);
    else if (loopName !== upper) x.note('changed', `fn:${upper}`, `${upper} was imported as Loop's ${loopName}.`);
    return call(loopName, args.slice(0, keep));
  };

  switch (upper) {
    case 'IF_THEN_ELSE': return call('IF_THEN_ELSE', args);
    case 'SMTHN':
    case 'SMOOTH_N':
    case 'SMOOTHN':
      return dropTail('SMOOTH_N', 3, 'initial value');
    case 'DELAYN':
    case 'DELAY_N':
      return dropTail('DELAY_N', 3, 'initial value');
    case 'DELAY': {
      // XMILE DELAY(input, delay time[, initial]) is a pipeline delay; with
      // no initial value it starts at the input's own initial value.
      x.note('changed', 'fn:DELAY', "DELAY (a fixed pipeline delay in XMILE) was imported as Loop's DELAY_FIXED.");
      return call('DELAY_FIXED', [args[0], args[1], args[2] ?? args[0]]);
    }
    case 'DELAY_FIXED':
      return call('DELAY_FIXED', [args[0], args[1], args[2] ?? args[0]]);
    case 'SAFEDIV':
      x.note('changed', 'fn:SAFEDIV', "SAFEDIV was imported as Loop's XIDZ (with a fallback value) or ZIDZ (without one).");
      return args.length >= 3 ? call('XIDZ', args.slice(0, 3)) : call('ZIDZ', args.slice(0, 2));
    case 'PI': return num(Math.PI);
    case 'SINH':
    case 'COSH':
    case 'TANH': {
      // No hyperbolic functions in Loop: written out with EXP, exactly.
      x.note('changed', `fn:${upper}`, `${upper} was written out with EXP, since Loop has no ${upper}.`);
      const ep = call('EXP', [args[0]]);
      const en = call('EXP', [{ type: 'Unary', op: '-', operand: args[0] }]);
      if (upper === 'SINH') return bin('/', bin('-', ep, en), num(2));
      if (upper === 'COSH') return bin('/', bin('+', ep, en), num(2));
      return bin('/', bin('-', ep, en), bin('+', ep, en));
    }
    case 'INT':
      // XMILE's INT is floor; Vensim's INTEGER (which xmutil writes as INT)
      // truncates toward zero.
      if (x.vendorKind === 'vensim') { x.note('changed', 'fn:INT', "INT from a Vensim file was imported as Loop's INTEGER (truncate toward zero), as Vensim computes it."); return call('INTEGER', args); }
      x.note('changed', 'fn:INT', "INT was imported as Loop's FLOOR, the XMILE meaning (round down).");
      return call('FLOOR', args);
    case 'MOD':
    case 'MODULO':
      if (x.vendorKind === 'vensim') {
        // Vensim's MODULO keeps the dividend's sign; Loop's is never negative.
        x.note('changed', 'fn:MOD', "MODULO from a Vensim file keeps the sign of the number being divided, so it was written as a - b * INTEGER(a / b).");
        return bin('-', args[0], bin('*', args[1], call('INTEGER', [bin('/', args[0], args[1])])));
      }
      return renamed('MODULO');
    case 'LOG':
      // XMILE LOG(x, base); a one-argument LOG is base 10, as in Loop.
      if (args.length === 2) return bin('/', call('LN', [args[0]]), call('LN', [args[1]]));
      return call('LOG', args);
    case 'NORMAL': return dropTail('NORMAL', 2, 'seed');
    case 'UNIFORM': return dropTail('UNIFORM', 2, 'seed');
    case 'POISSON': return dropTail('POISSON', 1, 'seed');
    case 'EXPRND': return dropTail('EXPONENTIAL', 1, 'seed');
    case 'TRIANGULAR': return dropTail('TRIANGULAR', 3, 'seed');
    case 'LOGNORMAL': {
      // XMILE/Stella LOGNORMAL(mean, stddev[, seed]) gives the mean and
      // standard deviation of the distribution itself; Loop's takes the
      // log-space mu and sigma. Convert exactly.
      x.note('changed', 'fn:LOGNORMAL', "LOGNORMAL(mean, sd) was converted to Loop's log-space LOGNORMAL(mu, sigma); the distribution is the same.");
      const [m, sd] = args;
      const v = call('LN', [bin('+', num(1), bin('^', bin('/', sd, m), num(2)))]);
      return call('LOGNORMAL', [bin('-', call('LN', [m]), bin('/', v, num(2))), call('SQRT', [v])]);
    }
    case 'TREND':
      return call('TREND', [args[0], args[1], args[2] ?? num(0)]);
    case 'FORECAST':
      return call('FORECAST', args.slice(0, 3));
    case 'NPV':
      return dropTail('NPV', 2, 'initial value and factor');
    case 'MIN':
    case 'MAX':
      if (args.length === 1) {
        x.note('changed', `fn:${upper}1`, `One-argument ${upper} over an array was imported as Loop's V${upper}.`);
        return call(`V${upper}`, [wholeArray(args[0])]);
      }
      return call(upper, args);
    case 'SUM':
    case 'MEAN':
      return call(upper, [wholeArray(args[0])]);
    case 'RAMP':
      return call('RAMP', args);
    case 'PULSE':
      return mapXmilePulse(args, state);
    case 'STEP':
      return call('STEP', args);
    default: break;
  }

  if (XMILE_RENAMES[upper]) return renamed(XMILE_RENAMES[upper]);
  const canonical = CANONICAL_FN_BY_UPPER.get(upper) || CANONICAL_FN_BY_UPPER.get(FN_ALIAS_BY_UPPER[upper]);
  if (canonical) return call(canonical, args);
  x.note('review', `fn:unknown:${upper}`, `${rawName}() has no Loop equivalent, so equations using it were imported unchanged and will not run until you rewrite them.`);
  return call(rawName, args);
}

// An XMILE expression macro, expanded where it is called: its body is
// parsed with each parameter bound to the caller's argument expression.
function expandMacro(macro, args, state) {
  if (args.length !== macro.params.length) {
    throw new Error(`Macro ${macro.name} takes ${macro.params.length} argument(s) but was called with ${args.length}.`);
  }
  const MARK = '\u0000macro:';
  const bindings = new Map(macro.params.map((p, i) => [p, args[i]]));
  const outer = state.xmile;
  const inner = {
    ...state,
    transformed: false,
    macroDepth: (state.macroDepth || 0) + 1,
    xmile: { ...outer, resolveName: (raw, quoted) => (bindings.has(canonicalXmileName(raw)) ? `${MARK}${canonicalXmileName(raw)}` : outer.resolveName(raw, quoted)) },
  };
  if (inner.macroDepth > 20) throw new Error(`Macro ${macro.name} calls itself too deeply.`);
  const tokens = tokenise(stripComments(String(macro.body).trim(), inner), inner);
  const parser = createParser(tokens, inner);
  const ast = parser.parseOr();
  if (tokens[parser.getPos()].type !== TT.EOF) throw new Error(`Macro ${macro.name}'s equation could not be read.`);
  const substitute = (node) => {
    if (!node || typeof node !== 'object') return node;
    if (node.type === 'Var' && node.name.startsWith(MARK)) return bindings.get(node.name.slice(MARK.length));
    const out = { ...node };
    for (const k of ['left', 'right', 'operand']) if (out[k]) out[k] = substitute(out[k]);
    if (out.args) out.args = out.args.map(substitute);
    return out;
  };
  outer.note('changed', `macro:${macro.name}`, `Calls to the macro ${macro.name} were expanded into their equations.`);
  return substitute(ast);
}

// XMILE PULSE(magnitude, first time[, interval]) moves `magnitude` units
// in one time step (its value is magnitude/DT for one DT), repeating every
// `interval` when that is above zero. Loop's PULSE(height, start, width)
// holds `height` for `width`. Vensim's own 2-argument PULSE(start, width)
// and a Loop file's own 3-argument PULSE keep their existing handling.
function mapXmilePulse(args, state) {
  const x = state.xmile;
  const vendor = (state.vendor || '').toLowerCase();
  if (x.vendorKind === 'loop') return call('PULSE', args);
  if (vendor.includes('vensim') && args.length === 2) return call('PULSE', remapPulseArgs(args, state));
  const dt = x.simSpecs?.dt;
  if (!Number.isFinite(dt) || args.length < 2 || args.length > 3) {
    x.note('review', `pulse:${args.length}`, `PULSE with ${args.length} argument(s) could not be converted; please rewrite it as Loop's PULSE(height, start, width).`);
    return call('PULSE', args);
  }
  const height = bin('/', args[0], num(dt));
  const rk4 = x.simSpecs?.method === 'rk4';
  x.note('changed', 'pulse', `XMILE PULSE(amount, start[, interval]) was converted to Loop's PULSE(amount / DT, start, DT), or PULSE_TRAIN when it repeats, so the same amount moves in one time step (DT = ${dt}).${rk4 ? ' The model uses RK4, which smooths a one-step pulse; Euler gives the exact XMILE result.' : ''}`);
  const interval = args[2];
  const isZero = !interval || (interval.type === 'Num' && interval.value <= 0);
  if (isZero) return call('PULSE', [height, args[1], num(dt)]);
  return call('PULSE_TRAIN', [height, args[1], num(dt), interval]);
}

// Vensim's documented 2-argument PULSE(start, duration) produces a pulse of
// implicit magnitude 1 — different ARGUMENT COUNT from Loop's own 3-argument
// PULSE(height, start, width), not just a different order, so this can't be
// a blind positional remap. Only this one, well-documented case is remapped
// with real confidence (and still warns, since inserting an implicit height
// is a genuine assumption the user should double-check); every other
// vendor, and every other argument count, is left completely unchanged and
// flagged — guessing at unfamiliar vendor semantics risks a silently WRONG
// import, which is worse than an equation the user has to look at once.
function remapPulseArgs(args, state) {
  if (args.length === 3) return args; // already Loop's own shape — no-op
  if (state.vendor && state.vendor.toLowerCase().includes('vensim') && args.length === 2) {
    state.transformed = true;
    state.warnings.push(`PULSE: assumed Vensim's PULSE(start, duration) form (implicit height 1) and rewrote it as PULSE(1, start, duration) — please verify the imported height/timing.`);
    return [{ type: 'Num', value: 1 }, args[0], args[1]];
  }
  state.warnings.push(`PULSE: found ${args.length} argument(s) (Loop expects 3: height, start, width) and the source vendor's PULSE argument order isn't one this importer has a confident mapping for — left unchanged, please review this equation.`);
  return args;
}

// 4H (FN-20): RANDOM UNIFORM(min, max, seed) -> UNIFORM(min, max) and
// RANDOM NORMAL(min, max, mean, stdev, seed) -> NORMAL(mean, stdev), the two
// well-documented Vensim RANDOM forms. Both drop the trailing seed
// argument (Loop seeds an entire run, not one draw — see distributions.js's
// createPrng) and warn about it; RANDOM NORMAL additionally drops the
// [min, max] clamp, since Loop's NORMAL has no such parameter, and warns
// about THAT separately since an unclamped draw is a real behavioural
// difference, not just lost metadata. An argument count that doesn't match
// either documented shape throws (caught by translateXmileEquation's own
// try/catch, same "leave the original text, warn, never guess" contract
// every other unrecognised construct gets) rather than silently mis-mapping
// positional arguments.
function remapRandomArgs(kind, args, state) {
  if (kind === 'UNIFORM') {
    if (args.length !== 3) throw new Error(`RANDOM UNIFORM: expected 3 arguments (min, max, seed), found ${args.length}.`);
    state.warnings.push('RANDOM UNIFORM(min, max, seed) rewritten as UNIFORM(min, max) — Loop seeds an entire run, not one call, so the seed argument was dropped.');
    return { type: 'Call', name: 'UNIFORM', args: [args[0], args[1]] };
  }
  // kind === 'NORMAL'
  if (args.length !== 5) throw new Error(`RANDOM NORMAL: expected 5 arguments (min, max, mean, stdev, seed), found ${args.length}.`);
  state.warnings.push("RANDOM NORMAL(min, max, mean, stdev, seed) rewritten as NORMAL(mean, stdev) — Loop's NORMAL has no [min, max] clamp and seeds an entire run rather than one call, so both the clamp and the seed argument were dropped; please verify the unclamped distribution is acceptable here.");
  return { type: 'Call', name: 'NORMAL', args: [args[2], args[3]] };
}

// After parsing an XMILE equation: lets the importer settle what needs
// the whole model to decide (a dimension name used as a subscript, a
// numeric subscript, a stock read in another stock's initial value).
// inAggregate marks the array argument of SUM/MEAN/VMIN/VMAX.
const AGGREGATE_FNS = new Set(['SUM', 'MEAN', 'VMIN', 'VMAX']);
function finalizeXmileAst(node, state, inAggregate) {
  const x = state.xmile;
  switch (node.type) {
    case 'IndexedVar': {
      const out = x.finalizeIndexed ? x.finalizeIndexed(node, inAggregate) : null;
      if (out) { state.transformed = true; return out; }
      return node;
    }
    case 'Var': {
      const out = x.finalizeVar ? x.finalizeVar(node) : null;
      if (out) { state.transformed = true; return out; }
      return node;
    }
    case 'Call': {
      const agg = AGGREGATE_FNS.has(node.name);
      // LOOKUP's first argument names a table; it is not a value.
      return { ...node, args: node.args.map((a, i) => (node.name === 'LOOKUP' && i === 0 ? a : finalizeXmileAst(a, state, agg && i === 0))) };
    }
    case 'BinOp': return { ...node, left: finalizeXmileAst(node.left, state, false), right: finalizeXmileAst(node.right, state, false) };
    case 'Unary':
    case 'Not': return { ...node, operand: finalizeXmileAst(node.operand, state, false) };
    default: return node;
  }
}

// ── Serializer ────────────────────────────────────────────────────────────
// Deliberately over-parenthesizes rather than trying to reproduce minimal,
// precedence-aware output — a correctness/simplicity trade-off, not an
// oversight: this text is only ever re-parsed by Loop's own parser (see
// xmile.js's call sites), and a slightly more bracketed but UNAMBIGUOUSLY
// correct equation beats a prettier one that risks a subtle precedence bug
// in a from-scratch reimplementation of equations.js's own precedence
// climb. Any node type reachable here is quoted the same way
// equations.js's own renameIdentifierInEquation does (BARE_IDENT_RE).
// Loop's own tokenizer (equations.js) only ever accumulates digits and '.'
// for a number — it has no concept of 'e'/'E' exponent notation. Plain
// `String(value)` switches to exponential form for very large (>=1e21) or
// very small (<1e-6-ish) magnitudes, which would silently mis-tokenize on
// re-parse (a lone "e" reads as the start of a new identifier). This
// virtually never fires for realistic SD model constants, but a
// dialect-imported file's literal values aren't under this app's control,
// so it's worth getting right rather than assuming.
function formatNumber(value) {
  const s = String(value);
  if (!/e/i.test(s)) return s;
  return value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 });
}

function serialize(node) {
  switch (node.type) {
    case 'Num': return formatNumber(node.value);
    case 'Var': return BARE_IDENT_RE.test(node.name) ? node.name : `"${node.name}"`;
    case 'IndexedVar': {
      const name = BARE_IDENT_RE.test(node.name) ? node.name : `"${node.name}"`;
      const index = (i) => {
        const bang = i.endsWith('!') ? '!' : '';
        const base = bang ? i.slice(0, -1) : i;
        return `${BARE_IDENT_RE.test(base) || base === '*' ? base : `"${base}"`}${bang}`;
      };
      return `${name}[${node.indices.map(index).join(', ')}]`;
    }
    case 'Unary': return `-(${serialize(node.operand)})`;
    case 'Not': return `NOT (${serialize(node.operand)})`;
    case 'BinOp': return `(${serialize(node.left)} ${node.op} ${serialize(node.right)})`;
    case 'Call': return `${node.name}(${node.args.map(serialize).join(', ')})`;
    case 'Raw': return `(${node.text})`;
    default: throw new Error(`Cannot serialize AST node type '${node.type}'.`);
  }
}

// ── Public entry point ───────────────────────────────────────────────────
// eqnText: the raw <eqn> text from the XMILE file.
// warnings: the SAME array xmile.js's importer already threads through
// every other warning it collects — this function only ever pushes to it,
// never replaces it.
// vendor: xmile.js's parsed header.vendor (a free-text string, may be
// undefined for a file with no vendor declared).
export function translateXmileEquation(eqnText, warnings, vendor, xmileOptions = null) {
  if (typeof eqnText !== 'string' || eqnText.trim() === '') return eqnText;
  const state = { transformed: false, warnings, vendor, xmile: xmileOptions };
  try {
    const src = stripComments(eqnText.trim(), state);
    if (xmileOptions && (src.trim() === '' || /^\?+$/.test(src.trim()))) { xmileOptions.placeholder?.(eqnText); return '0'; }
    const tokens = tokenise(src, state);
    const parser = createParser(tokens, state);
    const ast = parser.parseOr();
    const pos = parser.getPos();
    if (tokens[pos].type !== TT.EOF) {
      throw new Error(`Unexpected content after a complete expression (starting at '${tokens[pos].value || tokens[pos].type}').`);
    }
    const finalAst = xmileOptions ? finalizeXmileAst(ast, state, false) : ast;
    if (!state.transformed) return eqnText; // byte-identical no-op — nothing to change
    return serialize(finalAst);
  } catch (e) {
    warnings.push(`Could not translate equation "${eqnText}" — imported as-is, please review: ${e.message}`);
    return eqnText;
  }
}

// 4H (FN-20): translateXmileEquation's counterpart for a caller that also
// wants Vensim's WITH LOOKUP(input, ((x,y),…)) synthesized into real table
// functions — mdlImport.js, currently the only caller (see the WITH LOOKUP
// handling in parseBase above for why this is opt-in rather than folded
// into translateXmileEquation itself). Every other dialect transform
// (IF/THEN/ELSE, :AND:/:OR:/:NOT:, RANDOM UNIFORM/NORMAL, PULSE, case
// normalisation) still applies identically — this is a strict superset of
// translateXmileEquation's own translation, not a separate code path.
//
// makeTableName(): () => string — called once per WITH LOOKUP found, must
// return a fresh, unique table name (mdlImport.js's own slugId-backed
// generator, so a synthesized table's id/name never collides with a real
// model variable). Returns { text, tables }: `tables` is
// `[{ name, xyData }]`, one entry per WITH LOOKUP synthesized from this ONE
// equation (usually 0 or 1, never more than the equation's own WITH LOOKUP
// call count) — empty when nothing was found.
export function translateEquationWithTables(eqnText, warnings, vendor, makeTableName) {
  if (typeof eqnText !== 'string' || eqnText.trim() === '') return { text: eqnText, tables: [] };
  const state = { transformed: false, warnings, vendor, tables: [], makeTableName };
  try {
    const tokens = tokenise(eqnText.trim(), state);
    const parser = createParser(tokens, state);
    const ast = parser.parseOr();
    const pos = parser.getPos();
    if (tokens[pos].type !== TT.EOF) {
      throw new Error(`Unexpected content after a complete expression (starting at '${tokens[pos].value || tokens[pos].type}').`);
    }
    if (!state.transformed) return { text: eqnText, tables: [] };
    return { text: serialize(ast), tables: state.tables };
  } catch (e) {
    warnings.push(`Could not translate equation "${eqnText}" — imported as-is, please review: ${e.message}`);
    return { text: eqnText, tables: [] };
  }
}

// 4H (FN-20): mdlImport.js's own need — decomposing a Vensim stock's
// INTEG(net, init) net expression into separately-signed +/- terms (each
// becomes its own flow: a plain-addition term is an inflow, a subtracted
// one an outflow). Kept here rather than in mdlImport.js so the tokenizer/
// parser/serializer stay private to this file; the caller only ever sees
// plain text in and text-with-sign out, same "opt-in helper on top of the
// same shared grammar" shape translateEquationWithTables uses.
//
// Sign propagates correctly through arbitrary +/- nesting, parenthesized
// or not (`a - (b - c)` and `a - b + c` both decompose to the same three
// signed terms) — a term hits something OTHER than +/-/unary-minus (a
// product, a function call, a bare reference used as one whole term) and
// that whole subtree becomes ONE term, at whatever sign got propagated
// down to it. Returns null (never partial/wrong output) when the text
// doesn't parse at all — the caller's own documented fallback ("a
// non-decomposable net expression becomes a single net biflow") applies.
export function parseVensimNetTerms(text) {
  if (typeof text !== 'string' || text.trim() === '') return null;
  try {
    const state = { transformed: false, warnings: [], vendor: undefined };
    const tokens = tokenise(text.trim(), state);
    const parser = createParser(tokens, state);
    const ast = parser.parseOr();
    const pos = parser.getPos();
    if (tokens[pos].type !== TT.EOF) return null;

    const terms = [];
    function walk(node, sign) {
      if (node.type === 'BinOp' && (node.op === '+' || node.op === '-')) {
        walk(node.left, sign);
        walk(node.right, node.op === '-' ? -sign : sign);
      } else if (node.type === 'Unary') {
        walk(node.operand, -sign);
      } else {
        terms.push({ sign, text: serialize(node) });
      }
    }
    walk(ast, 1);
    return terms;
  } catch {
    return null;
  }
}

// ── Export: Loop equation -> XMILE equation ──────────────────────────────
// loopEquationToXmile(text, ctx) writes a Loop equation in XMILE's own
// vocabulary, so Stella and other XMILE tools read it with the same
// meaning: SMOOTH -> SMTH1, XIDZ/ZIDZ -> SAFEDIV, INITIAL -> INIT,
// IF_THEN_ELSE -> IF … THEN … ELSE, PULSE (height for a width) -> an
// explicit IF on TIME, LOOKUP(table, x) -> table(x), and names in XMILE
// identifier form.
//
// ctx: {
//   nameFor(loopName) -> XMILE identifier text for a variable,
//   elementFor(element) -> XMILE subscript text,
//   dimCount(loopName) -> number of dimensions of a variable (for x[*]),
//   note(kind, key, message): report hook (same shape as import's),
// }
// Returns the original text unchanged when nothing needed rewriting.
export function loopEquationToXmile(eqnText, ctx) {
  if (typeof eqnText !== 'string' || eqnText.trim() === '') return eqnText;
  const state = { transformed: false, warnings: [], vendor: 'Loop' };
  let ast;
  try {
    const tokens = tokenise(eqnText.trim(), state);
    const parser = createParser(tokens, state);
    ast = parser.parseOr();
    if (tokens[parser.getPos()].type !== TT.EOF) throw new Error('unexpected text after the equation');
  } catch (e) {
    ctx.note('review', `export-parse:${eqnText}`, `An equation couldn't be read for export and was written unchanged: ${eqnText} (${e.message}).`);
    return eqnText;
  }
  const out = { changed: false };
  const text = toXmile(ast, ctx, out);
  return out.changed ? text : eqnText;
}

function toXmile(node, ctx, out) {
  const w = (n) => toXmile(n, ctx, out);
  const changed = () => { out.changed = true; };
  switch (node.type) {
    case 'Num': return formatNumber(node.value);
    case 'Var': {
      if (node.name === 'TIME') return 'TIME';
      if (node.name === 'DATE') {
        ctx.note('review', 'export:DATE', 'DATE has no XMILE equivalent and was written unchanged; other tools will not recognise it.');
        return 'DATE';
      }
      const name = ctx.nameFor(node.name);
      if (name !== node.name) changed();
      return name;
    }
    case 'IndexedVar': {
      changed();
      const idx = node.indices.map(i => (i.endsWith('!') ? '*' : ctx.elementFor(i)));
      return `${ctx.nameFor(node.name)}[${idx.join(', ')}]`;
    }
    case 'Unary': changed(); return `(-${w(node.operand)})`;
    case 'Not': changed(); return `(NOT ${w(node.operand)})`;
    case 'BinOp': return `(${w(node.left)} ${node.op} ${w(node.right)})`;
    case 'Call': return callToXmile(node, ctx, out, w);
    default: throw new Error(`Cannot write AST node type '${node.type}'.`);
  }
}

// Loop name -> XMILE name, for calls whose arguments line up one-for-one.
const LOOP_TO_XMILE = {
  SMOOTH: 'SMTH1', SMOOTH3: 'SMTH3', SMOOTH_N: 'SMTHN', DELAY_N: 'DELAYN', DELAY_FIXED: 'DELAY',
  INITIAL: 'INIT', MODULO: 'MOD', LOG: 'LOG10', FLOOR: 'INT', EXPONENTIAL: 'EXPRND',
};
const NO_XMILE_EQUIVALENT = new Set(['SAMPLE_IF_TRUE', 'SAMPLE_ON_CHANGE', 'PINK_NOISE', 'DATA']);

function callToXmile(node, ctx, out, w) {
  const a = node.args;
  const changed = () => { out.changed = true; };
  const whole = (arg) => {
    // SUM(x) -> SUM(x[*]); x[Dim!] already writes as x[*].
    if (arg?.type === 'Var') {
      const n = Math.max(1, ctx.dimCount(arg.name));
      return `${ctx.nameFor(arg.name)}[${Array(n).fill('*').join(', ')}]`;
    }
    return w(arg);
  };
  switch (node.name) {
    case 'IF_THEN_ELSE': changed(); return `(IF ${w(a[0])} THEN ${w(a[1])} ELSE ${w(a[2])})`;
    case 'XIDZ': changed(); return `SAFEDIV(${w(a[0])}, ${w(a[1])}, ${w(a[2])})`;
    case 'ZIDZ': changed(); return `SAFEDIV(${w(a[0])}, ${w(a[1])})`;
    case 'INTEGER':
      // Loop's INTEGER truncates toward zero; XMILE's INT rounds down.
      changed();
      ctx.note('changed', 'export:INTEGER', 'INTEGER (truncate toward zero) was written as IF x < 0 THEN -INT(-x) ELSE INT(x), since XMILE INT rounds down.');
      return `(IF ${w(a[0])} < 0 THEN -INT(-${w(a[0])}) ELSE INT(${w(a[0])}))`;
    case 'PULSE':
      // Loop's PULSE holds `height` from start for `width`; XMILE's PULSE
      // is a one-step impulse, so write Loop's meaning out explicitly.
      changed();
      return `(IF TIME >= ${w(a[1])} AND TIME < ${w(a[1])} + ${w(a[2])} THEN ${w(a[0])} ELSE 0)`;
    case 'PULSE_TRAIN':
      changed();
      return `(IF TIME >= ${w(a[1])} AND MOD(TIME - ${w(a[1])}, ${w(a[3])}) < ${w(a[2])} THEN ${w(a[0])} ELSE 0)`;
    case 'LOOKUP': changed(); return `${ctx.nameFor(a[0].name)}(${w(a[1])})`;
    case 'LOGNORMAL': {
      // Loop's log-space (mu, sigma) -> XMILE's (mean, sd) of the distribution.
      changed();
      const mu = w(a[0]), sg = w(a[1]);
      const mean = `EXP(${mu} + (${sg} ^ 2) / 2)`;
      return `LOGNORMAL(${mean}, ${mean} * SQRT(EXP(${sg} ^ 2) - 1))`;
    }
    case 'VMAX': changed(); return `MAX(${whole(a[0])})`;
    case 'VMIN': changed(); return `MIN(${whole(a[0])})`;
    case 'SUM':
    case 'MEAN': changed(); return `${node.name}(${whole(a[0])})`;
    default: break;
  }
  if (LOOP_TO_XMILE[node.name]) { changed(); return `${LOOP_TO_XMILE[node.name]}(${a.map(w).join(', ')})`; }
  if (node.name === 'DATA') {
    ctx.note('review', `export:DATA`, `DATA(${node.args[0]?.name ?? 'series'}) reads an imported data series. The series' points are not part of the XMILE file, so the equation was written unchanged and other tools will not find the data. Re-enter the series there, for example as a lookup (graphical function).`);
  } else if (NO_XMILE_EQUIVALENT.has(node.name)) {
    ctx.note('review', `export:${node.name}`, `${node.name} has no XMILE equivalent and was written unchanged; other tools will not recognise it.`);
  }
  return `${node.name}(${a.map(w).join(', ')})`;
}
