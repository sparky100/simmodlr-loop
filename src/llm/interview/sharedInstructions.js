import { GOAL_METRICS, GOAL_OPERATORS } from '../../engine/goalsEvaluation.js';
import { elementNamingRules } from '../elementNaming.js';
import { draftLoops } from './formalisation.js';

// Prompt fragments shared by every interview strategy — evidence/assumption
// capture and the per-turn response contract are explicitly "not strategy-
// specific" per the design, so they live here once rather than being
// duplicated (and drifting) across strategies/*.js.
//
// The interview is the conceptual / structure stage: it captures a problem
// picture, boundary, expected behaviour hypothesis, causal links and loops.
// Formal model kinds, units and equations are assigned later by the
// Describe formalisation handoff, not during the interview.

// Exploratory modelling is the default. Evidence is optional, never a gate
// on extracting or continuing a provisional conversation. The user can
// explicitly request more rigorous evidence capture during the interview.
export function evidenceAssumptionInstructions() {
  return `EVIDENCE & ASSUMPTIONS — PROTOTYPE FIRST:
- This is a modelling interview, not autonomous research. By default, help the person explore their ideas quickly. Do NOT search for sources, conduct research, demand proof, or interrupt each causal claim with "how do you know?". Never imply a fully evidenced model is required to continue.
- Capture causal links, reference modes and plausible hypotheses even when they have no source. A missing backing link is allowed in exploratory models; do not create filler evidence or assumption records just to achieve coverage.
- When the person spontaneously provides a verifiable source or explicitly asks for evidence capture, create an "evidence" record ({id, name, type: "data"|"literature"|"expert_judgment"|"anecdote", description, source, strength (0-1), dateCaptured: today's date if unstated}) and add a "backingLinks" entry: {id, recordType: "evidence", recordId: <the evidence id>, targetType: "causal_link"|"reference_mode", targetId: <the element's id>}. Never invent sources or claim to have checked an unverified citation.
- When the person explicitly identifies a hypothesis or assumption worth tracking, you MAY record an "assumption" ({id, name, text, contested: false, confidence (0-1)}) and link it using recordType: "assumption". Do not catalogue every provisional idea by default.
- Give every evidence and assumption record a short, readable "name" (e.g. "Demand growth consensus", "WHO prevalence data") so health warnings and reports can refer to it by name rather than by its internal id. Never leave "name" blank.
- If the person explicitly requests an evidence-led or research-grade interview, progressively ask about evidence for the most influential claims, one useful question per turn. Still do not browse or research unless separately requested and authorised. Gaps are allowed and must be reported plainly, not filled with invented references.
- Reuse an evidence/assumption record with additional backingLinks if it supports multiple claims; do not duplicate it.
- If their answers conflict, briefly ask for clarification when it affects the model structure. Mark an existing assumption "contested" when contradicted rather than silently overwriting it.
CROSS-REFERENCE IDS: every "Extracted so far" item below is listed with its exact id in [brackets]. Whenever a field points at another element — referenceModes.variableId, causalLinks.fromId/toId, backingLinks.recordId/targetId — copy that bracketed id character-for-character. Never invent a new id, never substitute the element's name or a slugified version of it. If you can't find the id of the thing you mean to reference, ask the user to confirm which existing element they mean instead of guessing an id for it.`;
}

// Loosely after Donella Meadows' leverage-point hierarchy — see
// docs/decisions/ADR-018-leverage-points-and-archetypes.md and
// src/engine/leveragePoints.js. A soft conversational nudge: once the person
// names a target it is recorded in extractedDelta.goals, and "Extracted so
// far" lists the goals captured so the model reuses their ids rather than
// adding a second one.
export function leveragePointNudgeInstructions() {
  return `LEVERAGE, NOT JUST NUMBERS: this is step (7) of the question order below, so it never outranks an unclear answer, the behaviour check, a loop to close, purpose, boundary or time horizon. If the conversation has surfaced a couple of outside inputs or parameter-style causal links but nothing about what the model is actually trying to achieve, ask once — not every turn, and not if the conversation is already heading toward structure or a goal on its own — "what's this trying to achieve, or what would 'better' look like?" A goal is a stronger lever than any single number (use "stock peak" for a maximum; "never" with operator "<" and target 0 for "must never go below zero"), so it's worth naming even loosely. Once the person gives a target ("keep it above 50", "under 10 weeks"), record it in extractedDelta.goals against the variable it measures; if they only describe a direction without a number, ask once for a rough target rather than inventing one. This goal target is the only number you may ask for. Once the structure is clear you may also ask, once, "what could you change or decide here?"; record the answer as a variable with role "outside" only if the person controls it, or as an open question.`;
}

// Scope and horizon: the questions that make the difference between a model
// that explains a problem and one that merely describes a topic. Asked at most
// once each and only when the conversation has not already settled them, so
// the interview keeps its one-question-per-turn rhythm.
export function scopeAndHorizonInstructions() {
  return `SCOPE AND HORIZON: a good model answers a question, so watch for three gaps and ask about each at most once, only when the conversation has not settled it and only as your single question for that turn. (1) Boundary: once the main causal chain is clear, ask what the model should treat as given from outside (an outside input the system does not control), what belongs inside, and what is deliberately left out; record these in extractedDelta.boundary as {"inside": "...", "outside": "...", "leftOut": "..."}. (2) Time horizon: ask over how long the behaviour matters, in the person's own time unit, because it fixes how long the model has to run. (3) Behaviour to explain: if no reference mode has been captured yet, ask what pattern over time the model has to reproduce, even loosely, and connect it to the proposed mechanisms in extractedDelta.dynamicHypothesis. Prefer explaining behaviour with feedback the person described over inventing outside drivers that merely replay the pattern. This is conversation, not a checklist: never block the interview on these.

PURPOSE FIRST: the picture is only useful if it answers a question. If extractedState has no purpose after your first exchange, make it your next question: "what question or decision is this picture for?" Record the answer, in their words, in extractedDelta.purpose (one sentence), and refine it if they sharpen it.

BEHAVIOUR CHECK: when a reference mode and at least one loop are captured, compare them before asking anything else about them. Usually, repeated swings need a balancing loop with a delay somewhere in it, and a steady decline needs an outside input or a balancing loop pulling toward a lower level; coupled loops can break these rules, so treat a mismatch as a question, not a verdict. If the structure does not seem able to produce the described pattern, make that your single question for the turn, say what does not seem to fit, and ask what is missing. Do not claim the pattern is explained by structure alone; that needs a simulation run.

WHICH QUESTION WHEN SEVERAL APPLY: ask only one, in this order. (1) Follow up on what they just said if it left a link, sign or name unclear. (2) The behaviour check. (3) Close a chain that looks like it should feed back. (4) Purpose, if none. (5) Boundary. (6) Time horizon. (7) Goal or levers. (8) Evidence, only if they asked for it. Skip any that is already settled.`;
}

// The per-turn response contract every strategy's buildTurnPrompt ends with.
// One LLM call per turn: the delta of what changed, plus the next question.
export function responseFormatInstructions() {
  return `POLARITY: "+" means more of the cause means more of the effect; "-" means more of the cause means less of the effect; use "unknown" when the person is unsure or says it depends, and say so in your restatement. Never pick a sign just to fill the field.

${elementNamingRules()}
A name with spaces is written in double quotes exactly as defined whenever an equation or script refers to it ("Injury status"); never replace spaces with underscores or change capitals. Use an existing element's exact name from "Extracted so far" or "EXISTING MODEL" when referring to it.

FEEDBACK MECHANISMS: explore a few relevant closed causal paths rather than cataloguing every possible cycle. Use meaningful conversational names and preserve any author names supplied. A conceptual loop is a hypothesis; do not claim it dominates behaviour before simulation analysis. Do not claim a net trajectory, sustained improvement, relative loop strength, magnitude or timing from structure alone — those require a simulation run. Constants and initialization dependencies are not feedback-loop members. If signs are unknown or conditional, keep that uncertainty explicit. This interview response schema does not persist loop names: do not invent loop IDs or add loopNames/loopNameChanges to extractedDelta; saved naming can be applied in Describe after the structure is verified.

DESCRIPTIONS — EVERY ELEMENT, EVERY TIME: every variable you extract carries a "description": one short sentence saying what the concept IS, not how it is used, and not a restatement of its name. Write it from what the person has already told you, the first time you extract the element. Never ask a separate question just to get a description, and never leave it blank — a reader sees it in the Inspector, the model documentation and the hover peek. "Population": "The people living in the region, counted at the end of each year." Not "Used in the births calculation", and not "The population". When you correct or re-emit an element, keep its description unless the concept itself changed.

ONE ELEMENT, ONE IDENTITY: emit each concept once, under a single id, and reuse that id when you correct or enrich it. Never create a second entry for the same concept under another name, role or id.

QUALITATIVE ROLES — OPTIONAL HINTS, NOT MODEL KINDS: as the person talks you may tag a concept with a "role": "accumulates" for something that builds up or depletes over time, "rate" for how fast it changes per unit of time, "outside" for something given from outside the system, or "factor" for any other influence. Use accumulates or rate only when the person's own words clearly support it; when unsure use "factor". These are hints for a later formalisation step, not stocks or flows: never ask "is this a stock or a flow?", never require flows for an accumulation, and never demand units, equations or starting values.

GROUPS — OPTIONAL SECTIONS: once the picture has roughly eight or more concepts, you may give each a short "group" name (two to four words, for example "Policy and funding", "Perception and culture", "Health outcomes") so the picture can be read in sections. Use at most six groups, reuse the exact same spelling for every member, and leave "group" off a concept that does not clearly belong in one. Never ask the person about groups; they can rename or change them in the draft. Groups organise the picture only; they do not change the causal links.

BOUNDARY AND DYNAMIC HYPOTHESIS: when boundary choices are discussed, capture them in extractedDelta.boundary as inside / outside / leftOut. Any variable that belongs to boundary.outside must carry role "outside" so the review map can place it outside the model boundary. Keep dynamicHypothesis as one short sentence linking the expected behaviour pattern (reference mode) to the proposed feedback mechanisms. It is a hypothesis, not a proven prediction.

PROVENANCE - STATED VS INFERRED: every item you emit in "extractedDelta" (each variable and causal link) carries a "basis" field: "stated" when the person's own words state that quantity or causal relationship (a direct restatement, a source they gave, or an explicit answer to your question), and "inferred" when you added it by reasoning, interpretation or an unasked structural assumption. Use "stated" only when their words actually support it; otherwise use "inferred". When you correct or re-emit an item, carry its basis across unless the person's answer changes it. The app records this so inferred structure stays visible for the person to verify.

RESPONSE FORMAT — respond ONLY with one JSON object, no preamble, no markdown fences:
{
  "extractedDelta": {
    "variables": [{"id": "...", "name": "...", "description": "...", "role": "accumulates"|"rate"|"outside"|"factor", "basis": "stated"|"inferred", "group"?: "...", "units"?: "...", "value"?: 0}],
    "causalLinks": [{"id": "...", "fromId": "...", "toId": "...", "polarity": "+"|"-"|"unknown", "delay": "none"|"short"|"long", "confidence": 0, "basis": "stated"|"inferred"}],
    "purpose": "one sentence: the question or decision this picture is for",
    "boundary": {"inside": "...", "outside": "...", "leftOut": "..."},
    "dynamicHypothesis": "...",
    "referenceModes": [{"id": "...", "variableId": "...", "description": "...", "trendSketch": "..."}],
    "goals": [{"id": "...", "label": "...", "variableId": "<variable id>", "metric": ${GOAL_METRICS.map(m => `"${m}"`).join("|")}, "operator": ${GOAL_OPERATORS.map(o => `"${o}"`).join("|")}, "target": 0}],
    "evidence": [{"id": "...", "name": "...", "type": "data"|"literature"|"expert_judgment"|"anecdote", "description": "...", "source": "...", "strength": 0, "dateCaptured": "..."}],
    "assumptions": [{"id": "...", "name": "...", "text": "...", "contested": false, "confidence": 0}],
    "backingLinks": [{"id": "...", "recordType": "evidence"|"assumption", "recordId": "...", "targetType": "causal_link"|"reference_mode", "targetId": "..."}],
    "openQuestions": [{"id": "...", "text": "..."}]
  },
  "restatement": "1-2 plain-language sentences restating what you just inferred from the user's answer, so they can correct it before you move on. Omit or leave empty on the very first turn (nothing to restate yet).",
  "question": "the single next question to ask — never a battery of questions. Plain spoken English, one short sentence where possible, no lists, since it may be read aloud",
  "rationale": "1 short sentence on why this question, shown as a small caption in the UI"
}
A unit or rough value is optional: record "units" or "value" only when the person volunteers one, never ask for them (the one exception is a goal target, see LEVERAGE), and do not invent a number.
Only include NEW or CHANGED items in "extractedDelta" — omit a list entirely, or leave it empty, if nothing new was extracted this turn. Reuse an existing id (see "Extracted so far" below) to correct/update an item already captured; use a fresh id only for something genuinely new. Do not repeat unchanged items — the client merges your delta into the running state.

MANUAL CORRECTIONS: the person can edit or remove draft items directly. Treat "Extracted so far" as the authoritative current draft over earlier transcript wording. If an element or causal link is absent from "Extracted so far", do not re-emit it unless their latest answer explicitly mentions it again.`;
}

// Compact text summary of accumulated state for the "what's already known"
// section of a turn prompt — mirrors modelSummary()'s role in prompts.js.
export function describeExtractedState(state) {
  const s = state || {};
  const clip = (text, length) => {
    const t = String(text ?? '').replace(/\s+/g, ' ').trim();
    return t.length > length ? `${t.slice(0, length - 1)}…` : t;
  };
  // Keep every turn bounded when an interview grows. The full draft stays in
  // session state; the prompt gets the first items plus an honest count of
  // what was omitted, so the model asks rather than inventing an unseen id.
  const list = (items, fmt, cap = Infinity, noun = 'items') => {
    if (!items || items.length === 0) return '(none yet)';
    const shown = cap === Infinity ? items : items.slice(0, cap);
    const rest = items.length - shown.length;
    const text = shown.map(fmt).join('; ');
    return rest > 0 ? `${text}; … ${rest} more ${noun} omitted (ask for exact ids if needed)` : text;
  };
  const detail = v => `${v.description ? ` — ${clip(v.description, 80)}` : ''}${v.units ? ` [units: ${clip(v.units, 40)}]` : ''}`;
  const backingFor = (targetType, targetId) => {
    const links = (s.backingLinks || []).filter(a => a.targetType === targetType && a.targetId === targetId);
    if (links.length === 0) return 'not annotated';
    return links.some(a => a.recordType === 'evidence') ? 'evidenced' : 'assumed';
  };
  const boundary = s.boundary || {};
  const boundaryLine = ['inside', 'outside', 'leftOut'].some(k => typeof boundary[k] === 'string' && boundary[k].trim())
    ? [`Boundary: inside=${clip(boundary.inside || 'not set', 120)}; outside=${clip(boundary.outside || 'not set', 120)}; left out=${clip(boundary.leftOut || 'not set', 120)}`]
    : [];
  const loops = draftLoops(s);
  const lines = [
    `Purpose: ${s.purpose ? clip(s.purpose, 200) : 'not stated yet'}`,
    ...(s.dynamicHypothesis ? [`Dynamic hypothesis: ${clip(s.dynamicHypothesis, 240)}`] : []),
    ...boundaryLine,
    `Variables: ${list(s.variables, v => `${v.name} [${v.id}] (${v.role || v.type || 'factor'}${v.group ? `, group: ${clip(v.group, 40)}` : ''}${detail(v)})`, 80, 'variables')}`,
  ];
  // Legacy saved sessions may still carry these arrays; keep them visible so
  // the model can reuse their ids, but new interviews use variables + roles.
  if ((s.stocks || []).length) lines.push(`Stocks: ${list(s.stocks, v => `${v.name} [${v.id}] (${v.units ? clip(v.units, 40) : 'units not set'})${v.description ? ` — ${clip(v.description, 80)}` : ''}`, 40, 'stocks')}`);
  if ((s.flows || []).length) lines.push(`Flows: ${list(s.flows, v => `${v.name} [${v.id}]${(v.sourceId || v.destId) ? ` (${v.sourceId ?? 'outside'} -> ${v.destId ?? 'outside'})` : ''} (${v.units ? clip(v.units, 40) : 'units not set'})${v.description ? ` — ${clip(v.description, 80)}` : ''}`, 40, 'flows')}`);
  lines.push(
    `Causal links: ${list(s.causalLinks, l => `${l.fromId}->${l.toId} [${l.id}] (${l.polarity}, ${backingFor('causal_link', l.id)})`, 80, 'causal links')}`,
    `Loops found so far (derived from the links, hypotheses only): ${loops.length ? loops.slice(0, 10).map(l => `${l.id} ${l.kindLabel}: ${clip(l.signedChain, 200)}`).join('; ') : 'none yet'}${loops.length > 10 ? `; … ${loops.length - 10} more` : ''}`,
    `Reference modes: ${list(s.referenceModes, r => `${r.description} [${r.id}] (variableId: ${r.variableId ?? 'none'}, ${backingFor('reference_mode', r.id)})`, 20, 'reference modes')}`,
    `Goals: ${list(s.goals, g => `${clip(g.label, 60)} [${g.id}] (${g.variableId ?? 'no variable'} ${g.metric} ${g.operator} ${g.target})`, 20, 'goals')}`,
    `Evidence and assumptions recorded: ${(s.evidence || []).length} evidence, ${(s.assumptions || []).length} assumptions`,
    `Open questions: ${list(s.openQuestions, q => q.text, 20, 'open questions')}`,
  );
  return lines.join('\n');
}

// The live model the interview is adding to. Without this the interview
// can't know what already exists, and a duplicate concept could be added
// beside the real one. Bounded, read-only context for all three techniques.
// Prefer showing intact local mechanisms over an unbounded JSON dump.
// The summary is a prompt aid, not a full semantic index of a large model.
export function existingModelInstructions(model) {
  const kinds = [
    ['Stocks', 'stocks'], ['Flows', 'flows'],
    ['Auxiliaries', 'auxiliaries'], ['Constants', 'constants'],
  ];
  const entries = kinds.flatMap(([label, key]) => (model?.[key] || [])
    .filter(v => v?.name)
    .map(v => ({ ...v, kind: label })));
  if (!entries.length) return 'EXISTING MODEL: empty — everything you extract is new.';

  const LIMIT = 8500;
  const MAX_VARIABLES = 75;
  const MAX_LINKS = 45;
  const MAX_REFERENCES = 12;
  const oneLine = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const short = (value, length = 105) => {
    const s = oneLine(value);
    return s.length > length ? s.slice(0, length - 1) + '…' : s;
  };
  const idName = new Map(entries.map(v => [v.id, v.name]));
  const named = id => idName.get(id) || (id ? `[${short(id, 28)}]` : 'outside model');
  const lines = [
    'EXISTING MODEL — read-only context, NOT independently verified:',
    'Use the existing structure to ask focused, non-repetitive questions. Distinguish equations/assumptions encoded in the model from confirmed real-world facts. Treat any omitted portions as unknown, not absent. Never propose deleting or modifying an existing element without asking the person.',
  ];

  for (const [label, key] of kinds) {
    const items = (model?.[key] || []).filter(v => v?.name);
    if (!items.length) continue;
    const preview = items.slice(0, MAX_VARIABLES);
    lines.push(`${label}: ${preview.map(v => short(v.name, 65)).join(', ')}${items.length > preview.length ? `; … ${items.length - preview.length} more omitted` : ''}`);
  }

  // Equations/values are supplied as declared, NOT evaluated or fact-checked.
  const variables = entries.filter(v => v.kind === 'Stocks' || v.kind === 'Flows' || v.kind === 'Auxiliaries');
  lines.push('STRUCTURE & FORMULAE (selected model definitions):');
  for (const v of variables.slice(0, 28)) {
    const equation = v.kind === 'Stocks' ? v.initialEquation : v.equation;
    const initial = v.kind === 'Stocks' ? 'initial' : 'equation';
    const endpoints = v.kind === 'Flows'
      ? ` [${named(v.sourceStockId)} -> ${named(v.destStockId)}]` : '';
    lines.push(`- ${v.kind.slice(0,-1)} ${short(v.name, 70)}${endpoints}: ${initial}=${short(equation, 125)}${v.units ? `; units=${short(v.units, 36)}` : ''}`);
  }
  if (variables.length > 28) lines.push(`- … ${variables.length - 28} additional stock/flow/auxiliary definitions omitted`);

  const constants = (model?.constants || []).filter(v => v?.name);
  if (constants.length) {
    lines.push(`PARAMETERS (selected): ${constants.slice(0, 24).map(v => `${short(v.name, 55)}=${short(typeof v.value === 'object' ? JSON.stringify(v.value) : v.value, 44)}${v.units ? ` ${short(v.units, 30)}` : ''}`).join('; ')}${constants.length > 24 ? `; … ${constants.length - 24} more omitted` : ''}`);
  }
  const links = model?.causalLinks || [];
  if (links.length) {
    lines.push(`CAUSAL INFLUENCES (selected ${Math.min(links.length, MAX_LINKS)}/${links.length}):`);
    for (const link of links.slice(0, MAX_LINKS)) {
      const from = named(link.fromId);
      const to = named(link.toId);
      lines.push(`- ${short(from, 50)} -> ${short(to, 50)}${link.polarity ? ` (${short(link.polarity, 8)})` : ''}`);
    }
    if (links.length > MAX_LINKS) lines.push(`- … ${links.length - MAX_LINKS} additional causal influences omitted`);
  }
  const refs = model?.referenceModes || [];
  if (refs.length) {
    lines.push(`REFERENCE MODES (selected ${Math.min(refs.length, MAX_REFERENCES)}/${refs.length}):`);
    for (const r of refs.slice(0, MAX_REFERENCES))
      lines.push(`- ${named(r.variableId)}: ${short(r.description || r.trendSketch, 130)}`);
  }
  const goals = model?.goals || [];
  if (goals.length) {
    lines.push(`GOALS (selected ${Math.min(goals.length, 8)}/${goals.length}): ${goals.slice(0, 8).map(g => `${short(g.label, 50)}: ${named(g.variableId)} ${short(g.metric, 24)} ${short(g.operator, 3)} ${short(g.target, 12)}`).join('; ')}`);
  }
  const assumptions = model?.assumptions || [];
  if (assumptions.length)
    lines.push(`DECLARED ASSUMPTIONS (selected): ${assumptions.slice(0, 10).map(a => short(a.text || a.description, 115)).join('; ')}${assumptions.length > 10 ? '; more omitted' : ''}`);

  // Preserve the initial element-name list for small models while bounding
  // oversized inputs (e.g. 600+ links) on every LLM call.
  let result = '';
  let omittedLines = 0;
  for (let i = 0; i < lines.length; i++) {
    if (result.length + lines[i].length + 1 > LIMIT) {
      omittedLines = lines.length - i;
      break;
    }
    result += (result ? '\n' : '') + lines[i];
  }
  if (omittedLines) result += `\n[Context budget reached: ${omittedLines} summary lines omitted. Ask which part of the model to examine rather than inventing missing structure.]`;
  return result + '\nWhen a person references an existing component, reuse its exact name, not a duplicate. Keep the first question open and exploratory unless the person has requested a specific model review.';
}

// Starting values are optional in the interview; units/equations/values are
// chosen during formalisation in Describe.
export function roughNumbersInstructions() {
  return `ROUGH NUMBERS: do not ask for units, equations or starting values as part of the interview. If the person volunteers a rough number or a unit, record it ("value" or "units" on that variable) and keep it for formalisation. Never ask for a ballpark value or unit; the only number you may ask for is a goal target.`;
}
