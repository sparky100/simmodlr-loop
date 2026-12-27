// LLM API call via the shared llm-proxy Supabase Edge Function.
// ANTHROPIC_KEY (or whichever provider's key) is never exposed to the
// browser client — it lives server-side in platform_config / env secrets.
//
// Loop has no edge function of its own — it shares a Supabase project
// with the sibling DES Studio / Lens apps, and llm-proxy is DES Studio's
// deployed function (see
// docs/decisions/ADR-013-shared-llm-proxy-and-platform-config.md). The
// request/response shapes below match that function's actual contract
// (buildLlmRequest's {version, kind, messages, maxTokens, stream,
// responseFormat}, and a non-streaming Anthropic-Messages-shaped response)
// — a flat {prompt, max_tokens} body, which is what this file used to send,
// gets rejected with "At least one LLM message is required" by every call.

import { supabase } from '../db/supabase.js';
import { LLM_TASKS, LLM_RESPONSE_FORMATS, buildLlmRequest } from './contracts.js';

function getProxyUrl() {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
  return `${supabaseUrl.replace(/\/$/, '')}/functions/v1/llm-proxy`;
}

// The proxy passes a non-streaming provider response through untouched, so
// this needs to handle whichever raw shape the configured provider returns
// — Anthropic's Messages API ({content: [{text}]}) by default, with plain
// {text}/{completion} fallbacks for other provider shapes.
function extractResponseText(payload) {
  if (Array.isArray(payload?.content)) return payload.content.map(part => part?.text || '').join('');
  return payload?.text || payload?.completion || '';
}

// The message callLLM throws when there is no session. The proxy refuses
// an unauthenticated request anyway; saying so before the round trip gives
// the person something they can act on instead of a 401.
export const SIGN_IN_REQUIRED = 'Sign in to use the AI features.';

// Wording for a refused or failed AI call. The proxy answers 429 when a usage
// limit is hit and may answer with a JSON body carrying its own plain-English
// `message` (and when the limit resets); show that when it is there. Other
// statuses keep the technical form, which is what support needs to see.
export const AI_LIMIT_MESSAGE = 'You have reached the AI usage limit for now. Please wait a little and try again.';
export const AI_UNAVAILABLE_MESSAGE = 'The AI service is not available right now. Please try again in a few minutes.';

export function proxyErrorMessage(status, bodyText = '') {
  let friendly = '';
  try {
    const m = JSON.parse(bodyText)?.message;
    if (typeof m === 'string') friendly = m.trim();
  } catch { /* not JSON */ }
  if (status === 429) return friendly || AI_LIMIT_MESSAGE;
  if (status === 402 || status === 403) return friendly || AI_UNAVAILABLE_MESSAGE;
  if (status === 502 || status === 503 || status === 504) return friendly || AI_UNAVAILABLE_MESSAGE;
  return `LLM proxy returned ${status}${bodyText ? `: ${bodyText}` : ''}`;
}

export async function callLLM(prompt, maxTokens = 450, { feature } = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  const accessToken = session?.access_token;
  // Without this the header went out as the literal "Bearer undefined"
  // (review finding CR-27).
  if (!accessToken) throw new Error(SIGN_IN_REQUIRED);

  const resp = await fetch(getProxyUrl(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${accessToken}`,
    },
    body: JSON.stringify(buildLlmRequest({
      kind: LLM_TASKS.NARRATIVE,
      feature,
      messages: [{ role: 'user', content: prompt }],
      maxTokens,
      stream: false,
      responseFormat: LLM_RESPONSE_FORMATS.TEXT,
    })),
  });

  if (!resp.ok) {
    throw new Error(proxyErrorMessage(resp.status, await resp.text()));
  }

  const payload = await resp.json();
  return extractResponseText(payload);
}

// Same call as callLLM but with a prepared message list (system message first)
// and an optional cache hint, for callers whose prompt has a large unchanging
// start (Interview). Returns the reply text.
export async function callLLMMessages({ messages, cache }, maxTokens = 450) {
  const { data: { session } } = await supabase.auth.getSession();
  const accessToken = session?.access_token;
  if (!accessToken) throw new Error(SIGN_IN_REQUIRED);
  const resp = await fetch(getProxyUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${accessToken}` },
    body: JSON.stringify(buildLlmRequest({
      kind: LLM_TASKS.NARRATIVE, messages, maxTokens, stream: false,
      responseFormat: LLM_RESPONSE_FORMATS.TEXT, cache,
    })),
  });
  if (!resp.ok) throw new Error(proxyErrorMessage(resp.status, await resp.text()));
  return extractResponseText(await resp.json());
}

// GET diagnostics from the proxy itself — used by the admin AI Settings tab
// to show whether a provider key is configured (and a short, safe preview
// of it) without ever loading the real key into the browser.
export async function getLlmProxyStatus() {
  const { data: { session } } = await supabase.auth.getSession();
  const accessToken = session?.access_token;
  const resp = await fetch(getProxyUrl(), {
    method: 'GET',
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
  });
  if (!resp.ok) throw new Error(`LLM proxy status returned ${resp.status}`);
  return resp.json();
}

// True if this deployment has a Supabase project configured at all — the
// cheapest available signal that the LLM proxy could possibly be reachable
// (mirrors the sibling Lens app's isAiConfigured(), same shared project).
export function isAiConfigured() {
  return Boolean(import.meta.env.VITE_SUPABASE_URL);
}

// SSE parsing for streamNarrative() below — the proxy passes the provider's
// stream through untouched, so a chunk may contain a partial event; events
// are separated by a blank line, each event's `data:` line(s) hold one JSON
// payload (or the literal "[DONE]" sentinel).
function extractTokenFromSsePayload(payload) {
  if (!payload || payload === '[DONE]') return '';
  try {
    const data = JSON.parse(payload);
    return data?.delta?.text || data?.content_block?.text || data?.completion || data?.text || '';
  } catch {
    return '';
  }
}

// 3B (CR-19): processes every COMPLETE event in `buffer` and returns the
// unconsumed tail (a possibly-incomplete final event) for the caller to
// carry into the next network chunk. The old per-chunk version processed
// each chunk in isolation — a `data:` line or JSON payload split across
// two chunks failed JSON.parse and was silently dropped, so streamed Help
// Assistant answers could be missing words nondeterministically under
// real network conditions. With `flush: true` (stream end) the tail is
// processed too instead of carried.
function consumeSseEvents(buffer, onToken, { flush = false, onMeta } = {}) {
  const events = buffer.split(/\r?\n\r?\n/);
  const tail = flush ? '' : (events.pop() ?? '');
  for (const event of events) {
    const dataLines = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trim());
    if (!dataLines.length) continue;
    const payload = dataLines.join('\n');
    // A provider error mid-stream ("event: error", e.g. overloaded) and the
    // stop reason ("max_tokens" = cut off) used to be dropped here, so a
    // failed or truncated answer looked like a finished one.
    if (onMeta && payload && payload !== '[DONE]') {
      try {
        const data = JSON.parse(payload);
        if (data?.type === 'error' || (data?.error && !data?.delta)) {
          const e = data.error;
          onMeta({ error: typeof e === 'string' ? e : (e?.message || e?.type || 'The AI service reported an error') });
        }
        const stop = data?.delta?.stop_reason || data?.stop_reason || data?.choices?.[0]?.finish_reason;
        if (stop === 'max_tokens' || stop === 'length') onMeta({ truncated: true });
      } catch { /* not JSON: token extraction below ignores it too */ }
    }
    const token = extractTokenFromSsePayload(payload);
    if (token) onToken(token);
  }
  return tail;
}

// Streaming counterpart to callLLM() — used by the Help Assistant so a
// response renders token-by-token instead of appearing all at once after a
// multi-second wait. `prompt` is { kind, messages, maxTokens } (matching
// buildLlmRequest's shape) rather than a single string, since a chat
// assistant needs to send a full message history, not one flattened prompt.
export async function streamNarrative(prompt, { onToken, onComplete, onError, signal } = {}) {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const accessToken = session?.access_token;

    const resp = await fetch(getProxyUrl(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify(buildLlmRequest({
        kind: prompt.kind || LLM_TASKS.NARRATIVE,
        feature: prompt.feature,
        messages: prompt.messages,
        maxTokens: prompt.maxTokens || 800,
        stream: true,
        responseFormat: LLM_RESPONSE_FORMATS.TEXT,
      })),
      signal,
    });

    if (!resp.ok) {
      let detail = '';
      try { detail = await resp.text(); } catch { /* ignore */ }
      throw new Error(proxyErrorMessage(resp.status, detail));
    }

    if (!resp.body?.getReader) {
      // Fallback for environments without a streaming Response body reader
      // — deliver the whole answer as a single "token" rather than failing.
      const text = await resp.text();
      if (text) onToken?.(text);
      onComplete?.();
      return;
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    // 3B (CR-19): residual carries a partial trailing event (or a
    // mid-payload split) from one network chunk into the next — see
    // consumeSseEvents. decoder's stream flag likewise carries split
    // multi-byte characters.
    let residual = '';
    let done = false;
    let streamError = null;
    let truncated = false;
    const onMeta = meta => { if (meta.error) streamError = streamError || meta.error; if (meta.truncated) truncated = true; };
    while (!done) {
      const result = await reader.read();
      done = result.done;
      if (result.value) {
        residual += decoder.decode(result.value, { stream: !done });
        residual = consumeSseEvents(residual, token => onToken?.(token), { onMeta });
      }
    }
    if (residual) consumeSseEvents(residual, token => onToken?.(token), { flush: true, onMeta });
    if (streamError) throw new Error(`The AI service stopped partway: ${streamError}`);
    // Callers that ignore the argument behave exactly as before.
    onComplete?.({ truncated });
  } catch (error) {
    if (error?.name === 'AbortError') return;
    onError?.(error);
  }
}

// Whole-model generation/editing (Describe tab). Sent as kind
// "model_builder", which the shared proxy routes to platform_config's
// optional buildModel (a stronger model, chosen in Admin → AI Settings) with
// its own larger output ceiling — a whole model plus the reasoning that
// counts toward max_tokens doesn't fit the everyday per-run limit. Streamed
// rather than buffered because a long generation can run past the edge
// function's idle timeout if nothing is sent until the end; the caller
// still gets one complete string back, exactly like callLLM().
export function callModelBuilder(prompt, maxTokens = 16000) {
  return new Promise((resolve, reject) => {
    let text = '';
    streamNarrative(
      { kind: LLM_TASKS.MODEL_BUILDER, messages: [{ role: 'user', content: prompt }], maxTokens },
      {
        onToken: token => { text += token; },
        onComplete: info => (info?.truncated
          ? reject(new Error('The AI reply was cut off before it finished (output limit reached).'))
          : resolve(text)),
        onError: reject,
      },
    );
  });
}
