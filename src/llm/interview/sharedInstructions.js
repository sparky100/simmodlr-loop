import { GOAL_METRICS, GOAL_OPERATORS } from '../../engine/goalsEvaluation.js';
import { elementNamingRules } from '../elementNaming.js';

// Prompt fragments shared by every interview strategy — evidence/assumption
// capture and the per-turn response contract are explicitly "not strategy-
// specific" per the design, so they live here once rather than being
// duplicated (and drifting) across strategies/*.js.
//
// Scope: conversational "how do you know?" capture is limited to causal
// links and reference modes — the two element types actually elicited
// through dialogue. Stocks/flows/variables/feedback loops are annotatable
// manually via the canvas Inspector once the model is live, never
// proactively probed mid-interview. See
// docs/decisions/ADR-017-interview-elicitation.md.

// Exploratory modelling is the default. Evidence is optional, never a gate
// on extracting, promoting or running a provisional model. The user can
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
// src/engine/leveragePoints.js, which classifies the *promoted* model the
// same way. A soft conversational nudge: once the person names a target it is
// recorded in extractedDelta.goals, and "Extracted so far" lists the goals
// captured so the model reuses their ids rather than adding a second one.
export function leveragePointNudgeInstructions() {
  return `LEVERAGE, NOT JUST NUMBERS: if the conversation has surfaced a couple of exogenous variables or parameter-style causal links but nothing about what the model is actually trying to achieve, ask once — not every turn, and not if the conversation is already heading toward structure or a goal on its own — "what's this trying to achieve, or what would 'better' look like?" A goal is a stronger lever than any single number (use "stock peak" for a maximum; "never" with operator "<" and target 0 for "must never go below zero"), so it's worth naming even loosely. Once the person gives a target ("keep it above 50", "under 10 weeks"), record it in extractedDelta.goals against the variable it measures; if they only describe a direction without a number, ask once for a rough target rather than inventing one.`;
}

// Scope and horizon: the questions that make the difference between a model
// that explains a problem and one that merely describes a topic. Asked at most
// once each and only when the conversation has not already settled them, so
// the interview keeps its one-question-per-turn rhythm.
export function scopeAndHorizonInstructions() {
  return `SCOPE AND HORIZON: a good model answers a question, so watch for three gaps and ask about each at most once, only when the conversation has not settled it and only as your single question for that turn. (1) Boundary: once the main causal chain is clear, ask what the model should treat as given from outside (an exogenous input the system does not control) and what is deliberately left out; record the outside inputs as exogenous variables. (2) Time horizon: ask over how long the behaviour matters, in the person's own time unit, because it fixes how long the model has to run. (3) Behaviour to explain: if no reference mode has been captured yet, ask what pattern over time the model has to reproduce, even loosely. Prefer explaining behaviour with feedback the person described over inventing outside drivers that merely replay the pattern. This is conversation, not a checklist: never block the interview on these.`;
}

// The per-turn response contract every strategy's buildTurnPrompt ends with.
// One LLM call per turn: the delta of what changed, plus the next question.
export function responseFormatInstructions() {
  return `POLARITY: "+" means more of the cause means more of the effect; "-" means more of the cause means less of the effect; use "unknown" when the person is unsure or says it depends, and say so in your restatement. Never pick a sign just to fill the field.

${elementNamingRules()}
A name with spaces is written in double quotes exactly as defined whenever an equation or a script refers to it ("Injury status"); never replace spaces with underscores or change capitals. Use an existing element's exact name from "Extracted so far" or "EXISTING MODEL" when referring to it.

FEEDBACK MECHANISMS: explore a few relevant closed causal paths rather than cataloguing every possible cycle. Use meaningful conversational names and preserve any author names supplied. A conceptual loop is a hypothesis; do not claim it dominates behaviour before simulation analysis. Constants and initialization dependencies are not feedback-loop members. If signs are unknown or conditional, keep that uncertainty explicit. This interview response schema does not persist loop names: do not invent loop IDs or add loopNames/loopNameChanges to extractedDelta; saved naming can be applied in Describe after the structure is verified.

DESCRIPTIONS — EVERY ELEMENT, EVERY TIME: every variable, stock and flow you extract carries a "description": one short sentence saying what the concept IS, not how it is used, and not a restatement of its name. Write it from what the person has already told you, the first time you extract the element. Never ask a separate question just to get a description, and never leave it blank — a reader sees it in the Inspector, the model documentation and the hover peek. "Population": "The people living in the region, counted at the end of each year." Not "Used in the births calculation", and not "The population". When you correct or re-emit an element, keep its description unless the concept itself changed.

UNITS — EVERY QUANTITY, AS IT IS DISCUSSED: every stock, flow and variable you extract carries "units": what it is counted or measured in ("homes", "people", "£", "tonnes of CO2", "dimensionless" for a pure fraction or ratio). A unit is easiest to give at the moment the person is describing the thing, so fold it into the question you are already asking ("how many homes are waiting, or do you count them another way?") instead of adding a question later; never ask a separate round of unit questions. If their words already imply it ("about 2 million homes"), record it without asking. If they have not said and it is obvious from the name and context, record the plain unit you would expect and mention it in your restatement so they can correct it. A flow's units are its stock's units per the model's time unit ("homes/year"); say the time unit if it is not yet known. Never leave "units" empty, and keep a unit the person has given unless they change it. Do not invent a numeric value to go with a unit.

ONE ELEMENT, ONE KIND: as the interview formalises a candidate variable into a stock or a flow, it BECOMES that stock or flow — do not also keep it in "variables". Emit it once, under its new kind, carrying its description across; the same concept must never appear twice (an auxiliary "Population" beside a stock "Population" is the same mistake). If a variable you captured earlier has since been formalised, say so in the restatement and re-emit it under the new kind.

PROVENANCE - STATED VS INFERRED: every item you emit in "extractedDelta" (each stock, flow, variable and causal link) carries a "basis" field: "stated" when the person's own words state that quantity or causal relationship (a direct restatement, a source they gave, or an explicit answer to your question), and "inferred" when you added it by reasoning, formalisation or an unasked structural assumption. Use "stated" only when their words actually support it; otherwise use "inferred". When you correct or re-emit an item, carry its basis across unless the person's answer changes it. The app records this so inferred structure stays visible for the person to verify.

STOCKS ACCUMULATE, FLOWS DO THE ACCUMULATING — DECIDE THE KIND BY HOW THE QUANTITY IS MEASURED:
- A STOCK is an amount measured at one moment: "the number of people living in the region today", inventory on hand, cash in an account, installed capacity. It accumulates over time. Emit it in "stocks" with its starting amount in "initialEquation".
- A FLOW is an amount per unit of time: births per year, deaths per year, sales per month, hiring per week. Only a flow can change a stock: emit it in "flows" with sourceId/destId naming the stock it drains or fills (give only the end that exists in the model; omit the key or use null for a source or sink outside the model — never an id such as "outside"). A flow with both ends absent changes nothing. A stock with no flows never changes: if the person describes how a stock behaves over time, capture its inflow and outflow too.
- An AUXILIARY ("variables" with type "auxiliary") is calculated from other quantities at each step: a births-per-person rate, a share of women of childbearing age, a ratio or an expectation. It changes how fast a flow runs; it does not accumulate and is never a stock or flow.
- An EXOGENOUS variable ("variables" with type "exogenous") is an input or starting condition from outside the system: a starting population, a policy rate. It becomes a constant.
When a stock and the flows that fill or drain it first appear in the same turn, put them in the same extractedDelta with matching ids (the stock's own "id" in "stocks", referenced by the flows' sourceId/destId). Never model a rate as an auxiliary plus a causal link to a stock: a causal link cannot fill a stock. If the person describes a net rate whose direction is unclear ("migration"), ask whether it flows in, out, or both rather than choosing a net inflow.

RESPONSE FORMAT — respond ONLY with one JSON object, no preamble, no markdown fences:
{
  "extractedDelta": {
    "variables": [{"id": "...", "name": "...", "type": "exogenous"|"auxiliary", "description": "...", "units": "...", "value": 0, "basis": "stated"|"inferred"}],
    "stocks": [{"id": "...", "name": "...", "description": "...", "units": "...", "initialEquation": "...", "basis": "stated"|"inferred"}],
    "flows": [{"id": "...", "name": "...", "description": "...", "units": "...", "sourceId": "<stock id or null>", "destId": "<stock id or null>", "basis": "stated"|"inferred"}],
    "causalLinks": [{"id": "...", "fromId": "...", "toId": "...", "polarity": "+"|"-"|"unknown", "delay": "none"|"short"|"long", "confidence": 0, "basis": "stated"|"inferred"}],
    "referenceModes": [{"id": "...", "variableId": "...", "description": "...", "trendSketch": "..."}],
    "goals": [{"id": "...", "label": "...", "variableId": "<stock, flow or variable id>", "metric": ${GOAL_METRICS.map(m => `"${m}"`).join("|")}, "operator": ${GOAL_OPERATORS.map(o => `"${o}"`).join("|")}, "target": 0}],
    "evidence": [{"id": "...", "name": "...", "type": "data"|"literature"|"expert_judgment"|"anecdote", "description": "...", "source": "...", "strength": 0, "dateCaptured": "..."}],
    "assumptions": [{"id": "...", "name": "...", "text": "...", "contested": false, "confidence": 0}],
    "backingLinks": [{"id": "...", "recordType": "evidence"|"assumption", "recordId": "...", "targetType": "causal_link"|"reference_mode", "targetId": "..."}],
    "openQuestions": [{"id": "...", "text": "..."}]
  },
  "restatement": "1-2 plain-language sentences restating what you just inferred from the user's answer, so they can correct it before you move on. Omit or leave empty on the very first turn (nothing to restate yet).",
  "question": "the single next question to ask — never a battery of questions",
  "rationale": "1 short sentence on why this question, shown as a small caption in the UI"
}
"units" is required for every stock, flow and variable (see UNITS above). "value" and "initialEquation" are optional — only fill them in once the person has given a rough number (see ROUGH NUMBERS below).
Only include NEW or CHANGED elements in "extractedDelta" — omit a list entirely, or leave it empty, if nothing new was extracted this turn. Reuse an existing id (see "Extracted so far" below) to correct/update an item already captured; use a fresh id only for something genuinely new. Do not repeat unchanged elements — the client merges your delta into the running state.`;
}

// Compact text summary of accumulated state for the "what's already known"
// section of a turn prompt — mirrors modelSummary()'s role in prompts.js.
export function describeExtractedState(state) {
  const s = state || {};
  const list = (items, fmt) => ((items && items.length) ? items.map(fmt).join('; ') : '(none yet)');
  const clip = (text, length) => {
    const t = String(text ?? '').replace(/\s+/g, ' ').trim();
    return t.length > length ? `${t.slice(0, length - 1)}…` : t;
  };
  // Units and a description on each element: the prompt tells the model to
  // keep a unit the person gave, check that every element has one, and keep a
  // description when it re-emits an element, none of which it can do unseen.
  const detail = v => `${v.units ? `, ${clip(v.units, 40)}` : ', units missing'}${v.description ? ` — ${clip(v.description, 80)}` : ''}`;
  const backingFor = (targetType, targetId) => {
    const links = (s.backingLinks || []).filter(a => a.targetType === targetType && a.targetId === targetId);
    if (links.length === 0) return 'not annotated';
    return links.some(a => a.recordType === 'evidence') ? 'evidenced' : 'assumed';
  };
  return [
    `Variables: ${list(s.variables, v => `${v.name} [${v.id}] (${v.type}${detail(v)})`)}`,
    `Stocks: ${list(s.stocks, v => `${v.name} [${v.id}] (${v.units ? clip(v.units, 40) : 'units missing'})${v.description ? ` — ${clip(v.description, 80)}` : ''}`)}`,
    `Flows: ${list(s.flows, v => `${v.name} [${v.id}]${(v.sourceId || v.destId) ? ` (${v.sourceId ?? 'outside'} -> ${v.destId ?? 'outside'})` : ''} (${v.units ? clip(v.units, 40) : 'units missing'})${v.description ? ` — ${clip(v.description, 80)}` : ''}`)}`,
    `Causal links: ${list(s.causalLinks, l => `${l.fromId}->${l.toId} [${l.id}] (${l.polarity}, ${backingFor('causal_link', l.id)})`)}`,
    `Reference modes: ${list(s.referenceModes, r => `${r.description} [${r.id}] (variableId: ${r.variableId ?? 'none'}, ${backingFor('reference_mode', r.id)})`)}`,
    `Goals: ${list(s.goals, g => `${clip(g.label, 60)} [${g.id}] (${g.variableId ?? 'no variable'} ${g.metric} ${g.operator} ${g.target})`)}`,
    `Evidence and assumptions recorded: ${(s.evidence || []).length} evidence, ${(s.assumptions || []).length} assumptions`,
    `Open questions: ${list(s.openQuestions, q => q.text)}`,
  ].join('\n');
}

// The live model the interview is adding to. Without this the interview
// can't know what already exists, and "Promote" used to append duplicates
// (a second "population" next to the real one).
// Bounded, read-only model context for all three Interview techniques.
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

// The structure alone runs as flat lines (every value 0). Once it has
// stopped growing, a short pass for rough numbers and units gives the
// promoted skeleton something to start from.
export function roughNumbersInstructions() {
  return `ROUGH NUMBERS: once the structure has stopped growing, OFFER a short final pass for starting values; do not require it to promote or continue a conceptual prototype. Units are NOT part of this optional pass: they are collected as each element is discussed (see UNITS), so check at this point that every stock, flow and variable has them and fold any that are still missing into your next question. Ask one element at a time for a ballpark value only if useful and welcomed. Record answers in extractedDelta (stocks: "initialEquation"; exogenous variables: "value"). If they do not know or prefer to prototype, move on without repeated requests; Describe can later use clearly identified estimates to formulate equations.`;
}
