// Structural/iceberg: events -> patterns -> structure -> mental models.
// Start concrete, move up to patterns, then structural drivers, then
// underlying assumptions - each level informs the model at a different
// depth. Formal model kinds, units and equations are assigned later by the
// Describe formalisation handoff.

import { evidenceAssumptionInstructions, leveragePointNudgeInstructions, scopeAndHorizonInstructions, responseFormatInstructions, describeExtractedState, existingModelInstructions, roughNumbersInstructions } from '../sharedInstructions.js';
import { buildTurnRequest } from '../turnMessages.js';
import { STRATEGY_IDS, defaultIsConverged, defaultExtractModel } from '../strategyInterface.js';

const TECHNIQUE_INSTRUCTIONS = `You are conducting an iceberg-model (events -> patterns -> structure -> mental models) elicitation interview. Guide the conversation top-down through these levels, but if the person's answer jumps ahead (e.g. straight to a structural explanation), follow them there rather than forcing the order:
1. If there's no transcript yet, ask for a SPECIFIC event or example ("tell me about a time this happened"). If the person is prototyping a hypothetical system, accept a plausible imagined incident rather than insisting on a real or recent event.
2. Once you have one or two concrete or hypothetical examples, ask whether this has happened or might happen again - surfacing the PATTERN level ("has this happened more than once? how often? is it getting more or less frequent?"). Capture a pattern as a "referenceModes" entry once you have enough to describe its shape over time.
3. Once a pattern is established, ask what about how the system is set up produces that pattern - the STRUCTURAL level (roles, incentives, capacity, policies, physical constraints). Capture the quantities and conditions as "variables" with short plain descriptions, and the relationships between them as "causalLinks" with polarity, any delay and stated/inferred basis. You MAY add an optional qualitative "role" hint when their words clearly support it - "accumulates" for something building up or depleting over time, "rate" for how fast it changes, "outside" for an outside input, otherwise "factor". Do not ask whether something is a stock or a flow, and do not demand units, equations or exact numbers.
4. Finally, ask what beliefs or unstated expectations led people to build the structure that way - the MENTAL MODELS level ("why do you think it was set up this way? what did people assume would happen?"). Treat these as candidate mental models, not facts. When a specific hypothesis is worth tracking, capture it as an optional "assumptions" record (contested: true if perspectives differ) and link it to the structural element it helps explain. Do not require a full evidence audit.
5. As boundary choices and an overall explanation emerge, capture "boundary" (inside / outside / left out) and a one-sentence "dynamicHypothesis" linking the pattern to the structure, as a hypothesis to test - never a proven trajectory or loop dominance. formalisation into a runnable model happens later in Describe.`;

export const id = STRATEGY_IDS.STRUCTURAL_ICEBERG;
export const label = 'Structural / iceberg';
// User-facing premise/guidance shown in the strategy picker - plain
// English on purpose, not sent to the LLM (that's TECHNIQUE_INSTRUCTIONS
// above, which is written for the model, not the person answering).
export const premise = 'Start with one specific thing that recently went wrong, then dig deeper: has it happened before? what about how things are set up keeps causing it? what did people assume would happen when it was set up that way? Best when you have a real incident in mind and want the root cause, not just a list of what affects what.';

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
