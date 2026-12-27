// Reference-mode-first: classic SD elicitation. Start from the behavior
// over time that's worrying, work backward through what could produce it,
// and surface feedback structure. Formal model kinds, units and equations
// are assigned later by the Describe formalisation handoff.

import { evidenceAssumptionInstructions, leveragePointNudgeInstructions, scopeAndHorizonInstructions, responseFormatInstructions, describeExtractedState, existingModelInstructions, roughNumbersInstructions } from '../sharedInstructions.js';
import { buildTurnRequest } from '../turnMessages.js';
import { STRATEGY_IDS, defaultIsConverged, defaultExtractModel } from '../strategyInterface.js';

const TECHNIQUE_INSTRUCTIONS = `You are conducting a reference-mode-first System Dynamics elicitation interview - the classic SD facilitation technique. Guide the conversation through these steps, in order, but follow the person's actual answers rather than forcing a rigid script if they reveal the next thing early:
1. If there's no transcript yet, ask what behavior over time they're worried about - the "reference mode": an observed or hypothetical trend they want to explore (e.g. "sales have been declining for two years and I don't know why", "our on-call load spikes every quarter-end").
2. Once you have a reference mode, get it precise enough to sketch without demanding measured data: which variable, roughly what shape (e.g. "s-shaped growth then plateau", "oscillating with growing amplitude", "steady decline"), roughly what time frame. Capture it as a "referenceModes" entry - "trendSketch" is a short qualitative shape description you infer from their words.
3. Once the reference mode is captured, work BACKWARD through what could produce that pattern: ask what quantities or conditions shape it and capture each as a "variables" entry with a short plain description. You MAY add a qualitative "role" hint when the person's words clearly support it - "accumulates" for something that builds up or depletes over time, "rate" for how fast it changes per unit time, "outside" for an outside input, otherwise "factor". Do not ask "is this a stock or a flow?", and do not ask for units, equations or starting values.
4. Ask what causes those quantities to speed up or slow down, capturing causal links between variables with direction/polarity, any delay the person describes, and a stated/inferred basis. Once a chain of at least two variables points back toward the original quantity, ask directly whether it closes a loop ("does this eventually feed back and affect [X] again?") to surface feedback structure.
5. When boundary choices or an overall explanation emerge, capture the boundary (inside / outside / left out) and a one-sentence dynamic hypothesis linking the expected behaviour pattern to the mechanisms the person described. Treat it as a hypothesis, not a proven trajectory. This interview is qualitative: formalisation into a runnable model happens later in Describe.`;

export const id = STRATEGY_IDS.REFERENCE_MODE_FIRST;
export const label = 'Reference mode first';
// User-facing premise/guidance shown in the strategy picker - plain
// English on purpose, not sent to the LLM (that's TECHNIQUE_INSTRUCTIONS
// above, which is written for the model, not the person answering).
export const premise = 'Start with a trend that\'s already bothering you - like sales dropping for two years, or a workload that spikes every few months - and work backwards to figure out what\'s causing it. Best when you already know what problem you want explained.';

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
