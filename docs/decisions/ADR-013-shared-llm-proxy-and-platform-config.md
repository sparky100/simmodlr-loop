# ADR-013: Shared LLM proxy and platform config

**Status:** Accepted
**Date:** 2026-07-19

## Context

None of SD Studio's AI features (AI Designer, AI Insights narrative/query,
report recommendations) worked. SD Studio has no `supabase/functions`
directory of its own — it has never deployed an edge function — yet its
`src/llm/apiClient.js` posted to `${VITE_SUPABASE_URL}/functions/v1/llm-proxy`
as though one existed. Per ADR-012, SD Studio shares its Supabase project
(`znkknldzdfajcrpabtmg`) with the sibling DES Studio and Lens apps, and
`llm-proxy` is DES Studio's deployed function. SD Studio's client was
sending a legacy flat `{prompt, max_tokens}` body; the deployed function's
`normalizeRequest()` requires a `messages` array (or a narrow legacy path
that also needs a `model` field matching the live config exactly) — so
every SD Studio call was rejected with "At least one LLM message is
required."

Separately, there was no way for a platform admin to configure which LLM
provider/model/key SD Studio's AI features use — DES Studio has this via
its own AdminPanel, backed by a shared `platform_config` table.

Before making any change, the live project was inspected directly (via
Supabase MCP, not just by reading the sibling repo's source):

- `platform_config`: live, RLS-enabled (admin-only read/insert/update via
  the same `is_platform_admin()` ADR-012 already established), already
  holding a `key='llm'` row with a real provider, model, and API key
  configured, plus five other unrelated keys (`tier_policies`, `features`,
  `whisper`, `transcription`, `deepgram`) that belong to DES Studio/Lens
  features SD Studio has no involvement with.
- `llm-proxy`: deployed and active (version 19). Its actual deployed source
  was pulled and compared against the sibling repo's local clone to confirm
  the modern `{version, kind, messages, maxTokens, stream, responseFormat}`
  contract SD Studio needed to match was really what's live, not just what's
  committed.
- `admin_audit_log` / `log_admin_action()`: also live and already populated,
  from a DES-Studio-specific migration not covered by ADR-012's original
  live-project check.

No new migration or edge function deployment was needed — this is
application-code-only work.

## Decision

1. **Reuse `platform_config`/`llm-proxy` as shared, project-wide objects.**
   No new migration, no new edge function — same precedent ADR-012 set for
   `profiles`/`is_platform_admin()`/`feedback`. SD Studio's `src/db/models.js`
   gets `getPlatformConfig`/`setPlatformConfig` wrappers that read/write this
   table directly, exactly as it already does for `profiles`/`feedback`.
2. **SD Studio only ever touches `key='llm'`.** `platform_config` hosts
   several unrelated config domains for other apps sharing the project — SD
   Studio's code must never enumerate or read other keys, even though RLS
   would technically allow it for an admin.
3. **`src/llm/apiClient.js` now speaks the proxy's real contract.** A new
   `src/llm/contracts.js` (mirroring DES Studio's own module) builds
   requests via `buildLlmRequest()`; `callLLM(prompt, maxTokens)` keeps its
   existing exported signature and string return type — no call site
   (`AIDesigner.jsx`, `AIInsightsPanel.jsx`, `reportGenerator.js`) needed to
   change.
4. **LLM configuration is platform-wide, not per-app.** Because
   `platform_config` has no `app_name` column (unlike `feedback`), whichever
   app's admin last saved the `llm` row sets the provider/model/key for SD
   Studio, DES Studio, and Lens simultaneously. This mirrors ADR-012's
   already-accepted "platform admin is project-wide" reasoning, just applied
   to LLM config instead of the admin role itself — not a new kind of
   decision, but worth stating explicitly since this is the first time SD
   Studio's own admin surface can *write* to a table another app also
   depends on.
5. **SD Studio's AI Settings tab does not preload the real API key,
   diverging deliberately from DES Studio's own implementation.** DES
   Studio's `AdminPanel.jsx` loads the full plaintext key into component
   state and the form's password input on every panel open — readable in
   React state/the DOM the whole time, protected only by RLS. SD Studio's
   version instead leaves the key field blank on load and shows a masked
   status line ("Key configured (`sk-ant-api0...`)" / "No key configured")
   sourced from the proxy's own `GET /functions/v1/llm-proxy` diagnostic
   endpoint (`hasApiKey`/`apiKeyPreview`, already live). Saving with the
   field left blank keeps the stored key unchanged (`if (apiKey) value.apiKey
   = apiKey`) — an admin never has to re-enter a working key just to tweak
   temperature.
6. **`admin_audit_log`/`log_admin_action()` are used, but only best-effort.**
   Confirmed live and already populated, so — unlike the migrations covered
   by ADR-012's original check — there's no risk in depending on them. The
   save handler calls `logAdminAction('update_config', null, 'llm')` after a
   successful config save, wrapped so a logging failure never blocks or rolls
   back the save itself.

## What was explicitly not built

Same framing as ADR-012: no user/tier management, no audit-log viewer, no
"check proxy config" diagnostic panel beyond the one status line the AI
Settings tab already needs. This ADR does **update** ADR-012's "what was
explicitly not built" framing, though — SD Studio's admin surface is no
longer feedback-only; it now covers exactly two functional things (feedback
triage, AI provider config), both reusing shared cross-app objects rather
than owning new schema.

## Consequences

- Changing LLM settings from SD Studio's Admin Panel changes them for DES
  Studio and Lens too, and vice versa — this is a direct, intentional
  consequence of the shared `platform_config` design, not a bug.
- SD Studio ships zero new migrations and zero edge function changes for
  this feature, matching ADR-012's precedent.
- Any future SD-Studio-specific admin feature should keep following this
  pattern: reuse the shared object, filter/scope to the one key or column
  that's actually relevant, and never take on write access to config domains
  SD Studio has no functional need for.
- The masked-API-key divergence from DES Studio should be revisited if DES
  Studio's own `AdminPanel.jsx` later adopts the same masking approach —
  at that point this note can be removed rather than treated as a permanent
  difference between the two apps' admin panels.

## Amendment (October 2026): newer Claude models

The proxy (source: `sparky100/des-studio`, `supabase/functions/llm-proxy`)
is shared by Flow (DES Studio), Lens, Loop (this app) and Compass, all
reading the single `platform_config` `key='llm'` row — so a model change
applies to every app at once, and per-app model settings were considered and
rejected (one model for all apps). Newer Claude models (Opus 4.7/4.8 and
every 5.x model) reject the `temperature: 0.3` the proxy always sent, and
5.x models reason before answering, which counts toward `max_tokens` (Lens
sends 200-token JSON calls). The proxy now applies per-model request rules
centrally (`anthropicModelTraits` / `buildAnthropicRequest`): `temperature`
only for models that accept it, a 4096-token `max_tokens` floor and a default
`low` effort for reasoning-by-default models, an optional per-request
`effort`, and the server-side refusal fallback where it exists. Today's
models (e.g. `claude-haiku-4-5`) get byte-identical requests — pinned by the
proxy's own tests. Every app reads non-streamed replies by joining each
content block's `text`, so a leading `thinking` block (no `text`) is
already ignored and no app-side parsing change was needed. The admin model
list is kept identical across Flow, Lens and Loop: Haiku 5.5, Sonnet 5.5,
Opus 5.5, then Haiku 4.5 and Sonnet 4.6. The proxy must be deployed before
the shared setting is switched to a 5.x model.

## Amendment (October 2026): a separate model for building models

One shared model is still the rule, with one exception: generating or
editing a whole model as one long JSON document (Loop's Describe tab, Flow's
AI model builder) is where a cheap model most often fails (wrong names,
units, algebraic loops, or running out of tokens), while every other call
(interview turns, narratives, suggestions, help) is fine on it.

- `platform_config` `key='llm'` gains an optional `buildModel` (and an
  optional `buildMaxTokensPerRun`, default 16000). Requests of kind
  `model_builder` use `buildModel` when it is set; every other request, and
  every request when it is unset, uses `model` exactly as before.
- Build requests get their own output ceiling instead of `maxTokensPerRun`
  (8192 in the live row), which is too small for a whole model plus the
  reasoning that counts toward `max_tokens` on 5.x models.
- Loop's Describe now sends its generate/retry/correction calls as
  `model_builder`, streamed (`callModelBuilder` in `src/llm/apiClient.js`)
  so a long generation can't hit the edge function's idle timeout. Flow
  already sent `model_builder`; its non-streaming retry path's client
  timeout went from 60s to 150s.
- Admin → AI Settings in Flow, Lens and Loop shows "Model for building
  models" ("Same as above" = unset). All three panels now save the stored
  row with their fields laid over it, instead of a fresh object, so one
  app's save can't silently drop a field another app's panel (or a stored
  API key) relies on.

## Amendment (2026-12-26): optional model per feature

`platform_config` `llm` may hold `featureModels` (`{ featureId: model }`), set in
Admin → AI Settings → Model per feature. A request tagged with a `feature` id
(`LLM_FEATURES` in `src/llm/contracts.js`: help, results, ask_model) runs on that
model; with none set, behaviour is unchanged. The shared proxy (Flow repo) does the
routing; each app's Admin panel edits only the ids it lists, so one app's save
never drops another's. Feature ids are shared across Flow, Loop and Lens: never
rename one.
