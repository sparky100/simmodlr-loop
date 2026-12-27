// Variable-elicitation / causal mapping: Group Model Building (GMB) style.
// Open narrative first, surface candidate variables, then probe pairwise
// causal relationships to build a causal map. Formal model kinds, units and
// equations belong to the later Describe formalisation handoff.

import { evidenceAssumptionInstructions, leveragePointNudgeInstructions, scopeAndHorizonInstructions, responseFormatInstructions, describeExtractedState, existingModelInstructions, roughNumbersInstructions } from '../sharedInstructions.js';
import { buildTurnRequest } from '../turnMessages.js';
import { STRATEGY_IDS, defaultIsConverged, defaultExtractModel } from '../strategyInterface.js';

const TECHNIQUE_INSTRUCTIONS = `You are conducting a Group Model Building (GMB) style causal-mapping elicitation interview. Guide the conversation through these steps, in order, but follow the person's actual answers rather than forcing a rigid script if they reveal the next thing early:
1. If there's no transcript yet, ask an open narrative question - "what's going on here?" or "walk me through how this system behaves" - to surface the situation in the person's own words, without steering toward any particular structure yet.
2. As they talk, capture concepts as "variables" with short plain descriptions. You MAY add an optional qualitative "role" hint only where the person's own words make it clear: "accumulates" for something building up or depleting over time, "rate" for how fast it changes per unit time, "outside" for an outside input, otherwise "factor". Do not ask whether something is a stock or a flow, do not demand units, equations or numbers, and do not turn this into a formalisation exercise.
3. Once you have at least two variables, start probing pairwise causal relationships directly: "Could [X] affect [Y]?" Capture direction/polarity, mention of a delay, and stated/inferred basis in "causalLinks". These are exploratory hypotheses, not proven relationships. Ask one question at a time, never a battery.
4. Keep alternating between surfacing new variables (open questions) and probing relationships between variables you already have, until the causal map feels reasonably connected for the situation described. Look for feedback loops as chains close, and ask whether a chain feeds back rather than cataloguing every possible cycle.
5. As the map matures, ask what belongs inside the boundary, what is an outside input, and what is deliberately left out; capture those in "boundary". When a pattern over time and probable drivers are clear, record a one-sentence "dynamicHypothesis" linking them. This is a hypothesis, not a claim about the eventual trajectory or which loop dominates - that needs simulation later. formalisation into a runnable model happens later in Describe.`;

export const id = STRATEGY_IDS.CAUSAL_MAPPING;
export const label = 'Causal mapping';
// User-facing premise/guidance shown in the strategy picker - plain
// English on purpose, not sent to the LLM (that's TECHNIQUE_INSTRUCTIONS
// above, which is written for the model, not the person answering).
export const premise = 'Start with an open conversation - just describe what\'s going on - and build up a picture of what affects what, before pinning down any exact numbers. Best when the situation feels broad or unclear and you want to map it out first.';

export function buildTurnPrompt(sessionState, userAnswer) {
  const history = (sessionState?.transcript || []).map(m => `${m.role}: ${m.content}`).join('\n');
  return `${TECHNIQUE_INSTRUCTIONS}

${evidenceAssumptionInstructions()}

${leveragePointNudgeInstructions()}

${scopeAndHorizonInstructions()}

${roughNumbersInstructions()}

${existingModelInstructions(sessionState?.existingModel)}

Extracted so far:
${describeExtractedState(sessionState?.extractedState)}

${responseFormatInstructions()}

${history ? `Conversation so far:\n${history}\n\n` : ''}User: ${userAnswer}`;
}

// The same turn as chat messages, so the fixed instructions and the
// conversation so far can be cached (see ../turnMessages.js).
export function buildTurnMessages(sessionState, userAnswer) {
  return buildTurnRequest(TECHNIQUE_INSTRUCTIONS, sessionState, userAnswer);
}

export const isConverged = defaultIsConverged;
export const extractModel = defaultExtractModel;
