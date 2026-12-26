// The Interview turn as chat messages instead of one text block, so the
// provider can cache it. Everything that stays the same from turn to turn
// (technique, rules, response format, the existing model) goes in the system
// message. The conversation so far follows as real chat turns, so each turn's
// prefix is the previous turn's prefix plus one exchange. The one thing that
// changes every turn, "Extracted so far", sits in the final user message,
// after everything that can be cached.
//
// The request carries `cache: 'prefix'` (see contracts.js). A proxy that
// supports it marks the system block and the last prior message as cache
// breakpoints; a proxy that does not simply ignores the field and the request
// is an ordinary chat request.

import {
  evidenceAssumptionInstructions, leveragePointNudgeInstructions, scopeAndHorizonInstructions,
  responseFormatInstructions, describeExtractedState, existingModelInstructions, roughNumbersInstructions,
} from './sharedInstructions.js';

// The opening turn has no person's answer to replay; the transcript can start
// with the AI's question, and chat APIs want the first message from the user.
const TRANSCRIPT_LEAD_IN = '(The interview has started.)';

export function interviewSystemPrompt(techniqueInstructions, existingModel) {
  return `${techniqueInstructions}

${evidenceAssumptionInstructions()}

${leveragePointNudgeInstructions()}

${scopeAndHorizonInstructions()}

${roughNumbersInstructions()}

${existingModelInstructions(existingModel)}

${responseFormatInstructions()}`;
}

// Alternating user/assistant messages, starting with a user message. Error
// notices the app put in the transcript (`system: true`) were never said by
// the AI, so they are left out.
export function transcriptToChat(transcript) {
  const chat = [];
  for (const m of transcript || []) {
    if (!m || m.system) continue;
    const content = String(m.content ?? '').trim();
    if (!content) continue;
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    const last = chat[chat.length - 1];
    if (last && last.role === role) last.content += `\n\n${content}`;
    else chat.push({ role, content });
  }
  if (chat.length && chat[0].role === 'assistant') chat.unshift({ role: 'user', content: TRANSCRIPT_LEAD_IN });
  return chat;
}

// -> { messages, cache } ready for callLLMMessages().
export function buildTurnRequest(techniqueInstructions, sessionState, userAnswer) {
  const chat = transcriptToChat(sessionState?.transcript);
  const finalText = `Extracted so far:\n${describeExtractedState(sessionState?.extractedState)}\n\nUser: ${userAnswer}`;
  const last = chat[chat.length - 1];
  if (last && last.role === 'user') last.content += `\n\n${finalText}`;
  else chat.push({ role: 'user', content: finalText });
  return {
    messages: [{ role: 'system', content: interviewSystemPrompt(techniqueInstructions, sessionState?.existingModel) }, ...chat],
    cache: 'prefix',
  };
}
