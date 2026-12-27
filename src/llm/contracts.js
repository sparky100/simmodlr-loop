// Request contract for the shared `llm-proxy` Supabase Edge Function. SD
// Studio has no edge function of its own -- it shares a Supabase project
// with the sibling DES Studio / Lens apps (see
// docs/decisions/ADR-013-shared-llm-proxy-and-platform-config.md), and
// `llm-proxy` is DES Studio's deployed function. This module mirrors DES
// Studio's own src/llm/contracts.js so requests match exactly what the
// deployed function's normalizeRequest() expects.

export const LLM_CONTRACT_VERSION = '2026-05-05';

export const LLM_TASKS = Object.freeze({
  NARRATIVE: 'narrative',
  COMPARISON: 'comparison',
  SENSITIVITY: 'sensitivity',
  MODEL_BUILDER: 'model_builder',
  SUGGESTION: 'suggestion',
  QUERY: 'query',
  BATCH_ANALYSIS: 'batch_analysis',
});

export const LLM_RESPONSE_FORMATS = Object.freeze({
  TEXT: 'text',
  JSON: 'json',
});

// Features an admin can give their own model (Admin > AI Settings). The ids
// are stored in platform_config 'llm'.featureModels, shared by Flow, Loop and
// Lens, so never rename one. Whole-model building keeps its own setting
// (buildModel). Loop sends a feature id from the call site, because most of
// its prompts share the same request kind.
export const LLM_FEATURES = Object.freeze([
  { id: 'help', label: 'Help assistant' },
  { id: 'results', label: 'Results write-ups' },
  { id: 'ask_model', label: 'Questions about a model' },
]);

const FEATURE_IDS = new Set(LLM_FEATURES.map(f => f.id));

const TASK_SET = new Set(Object.values(LLM_TASKS));
const FORMAT_SET = new Set(Object.values(LLM_RESPONSE_FORMATS));

function normaliseMessages(messages = []) {
  return messages
    .filter(message => message && typeof message === 'object')
    .map(message => ({
      role: message.role === 'assistant' || message.role === 'assistant-confirm'
        ? 'assistant'
        : message.role === 'system'
          ? 'system'
          : 'user',
      content: String(message.content || ''),
    }))
    .filter(message => message.content.trim());
}

export function buildLlmRequest({
  kind = LLM_TASKS.NARRATIVE,
  messages = [],
  maxTokens = 450,
  stream = true,
  responseFormat = LLM_RESPONSE_FORMATS.TEXT,
  feature,
  cache,
} = {}) {
  const task = TASK_SET.has(kind) ? kind : LLM_TASKS.NARRATIVE;
  const format = FORMAT_SET.has(responseFormat) ? responseFormat : LLM_RESPONSE_FORMATS.TEXT;
  const tokenLimit = Math.min(Math.max(Number(maxTokens) || 450, 1), 16000);

  return {
    version: LLM_CONTRACT_VERSION,
    app: "loop",
    kind: task,
    ...(FEATURE_IDS.has(feature) ? { feature } : {}),
    messages: normaliseMessages(messages),
    maxTokens: tokenLimit,
    stream: Boolean(stream),
    responseFormat: format,
    // Optional caching hint: 'prefix' asks the proxy to cache the system
    // message and every message before the last one. A proxy that does not
    // know the field ignores it. Left out unless asked for, so every other
    // request is byte-for-byte what it was.
    ...(cache === 'prefix' ? { cache } : {}),
  };
}
