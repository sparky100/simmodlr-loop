// CRUD wrappers for sd_models, sd_runs, sd_scenarios.
// Every query filtered by user_id. RLS enforces at DB level too.
// Never called directly from UI components — always via this module.

import { supabase } from './supabase.js';
import { deletePrecomputedResults } from './publishedSimulators.js';

const EMPTY_MODEL_JSON = {
  stocks: [], flows: [], auxiliaries: [], constants: [],
  tableFunctions: [], causalLinks: [], goals: [],
  // Named, ordered sections of outputs (engine/outputGroups.js). Empty means
  // "not curated yet"; the Run settings editor fills it in.
  outputGroups: [],
  graph: { nodes: {}, edges: [] },
  experimentDefaults: {
    stopTime: 100, dt: 0.25, integrationMethod: 'rk4',
    warmupPeriod: 0, seed: null, stochasticTerms: false,
    outputVariables: [], timeUnit: 'unitless', startDate: null,
  },
};

// ── Models ────────────────────────────────────────────────────────────────────

// Optimistic-concurrency error codes returned by updateModel/updateModelField
// (see docs/decisions/ADR-023-optimistic-concurrency.md).
export const SD_VERSION_CONFLICT  = 'SD_VERSION_CONFLICT';
export const SD_UPDATE_DENIED     = 'SD_UPDATE_DENIED';
export const SD_MODEL_UNAVAILABLE = 'SD_MODEL_UNAVAILABLE';

// The library's lists carry no model_json: the largest models are close to a
// megabyte each, and the list only needs names, tags and dates to draw its
// cards. Each card's counts and health come afterwards, from
// getModelJsons() in the background (see ui/library/modelSummaries.js).
const LIST_COLUMNS = 'id, name, description, is_public, is_locked, tags, created_at, updated_at, row_version';

export async function getModels(userId) {
  return supabase
    .from('sd_models')
    .select(LIST_COLUMNS)
    .eq('user_id', userId)
    .order('updated_at', { ascending: false });
}

// The model JSON of a few models at once, for the library's background
// summaries. RLS decides what the caller may read, as for the lists.
export async function getModelJsons(ids) {
  return supabase
    .from('sd_models')
    .select('id, model_json, updated_at')
    .in('id', ids);
}

export async function getModel(id) {
  return supabase
    .from('sd_models')
    .select('*')
    .eq('id', id)
    .single();
}

export async function createModel(userId, name, description = '', modelJson = EMPTY_MODEL_JSON, tags = []) {
  return supabase
    .from('sd_models')
    .insert({ user_id: userId, name, description, model_json: modelJson, ...(tags.length ? { tags } : {}) })
    .select()
    .single();
}

// Used by XMILE import — creates a model pre-populated with a full model_json
// (e.g. parsed from an imported file) instead of the empty starter model.
export async function createModelFromJson(userId, name, description, modelJson) {
  return supabase
    .from('sd_models')
    .insert({ user_id: userId, name, description, model_json: modelJson })
    .select()
    .single();
}

// Optimistic concurrency (ADR-023). Pass the row_version the caller last
// read; the .eq('row_version', ...) filter makes this a compare-and-swap
// enforced by Postgres, not just a client-side check. Omit expectedVersion
// only for a deliberate unconditional write, or to tolerate a build briefly
// running against a pre-008 database. (No client-side updated_at stamp here
// — 001_sd_studio_tables.sql's sd_models_updated_at trigger unconditionally
// overwrites it server-side on every update anyway.)
export async function updateModel(id, updates, expectedVersion = null) {
  let q = supabase.from('sd_models').update({ ...updates }).eq('id', id);
  if (expectedVersion != null) q = q.eq('row_version', expectedVersion);
  const { data, error } = await q.select().single();
  if (!error) return { data, error: null };
  if (error.code !== 'PGRST116' || expectedVersion == null) return { data: null, error };

  // PGRST116 from an UPDATE means zero rows matched the filters. Three
  // distinct causes; a re-read tells them apart. Getting this wrong matters:
  // reporting an RLS denial as a version conflict would send the caller into
  // an unwinnable retry loop (retrying at the "fresh" version still matches
  // zero rows, forever, since the real problem is permission, not staleness).
  const { data: latest, error: readErr } = await getModel(id);
  if (readErr || !latest) {
    return { data: null, error: { code: SD_MODEL_UNAVAILABLE, message: 'This model is no longer available — it may have been deleted, or your access removed.' } };
  }
  if (latest.row_version === expectedVersion) {
    return { data: null, error: { code: SD_UPDATE_DENIED, message: 'You do not have permission to save changes to this model.', latest } };
  }
  return { data: null, error: { code: SD_VERSION_CONFLICT, message: 'This model was changed by someone else since you opened it.', latest } };
}

// Narrow, absolute-value field patches only (tags, lock flag, visibility
// flag, a causal-links backfill on a just-created row). Reapplying the same
// intended value on top of a freshly-read row is unambiguously correct for
// these and can't discard anyone's *content* edits — which is why this
// retries silently where a full-model save must not (see ModelDetail.jsx's
// handleSave, which surfaces a real conflict-resolution choice instead).
// Retries exactly once; a second conflict (or a denial) is returned as-is.
export async function updateModelField(id, updates, expectedVersion = null) {
  const first = await updateModel(id, updates, expectedVersion);
  if (first.error?.code !== SD_VERSION_CONFLICT) return first;
  return updateModel(id, updates, first.error.latest.row_version);
}

// A write that changes nothing is a failure. Row-level security does not
// reject a refused update or delete: it quietly matches zero rows and reports
// no error, so a refused removal looks like a success. Ask for the changed
// rows back and treat an empty answer as "refused". Callers show `error` and
// change the screen only when it is null. See tests/ui/dbWritesChecked.test.js.
export const REFUSED_MESSAGE = 'the change was refused (you may no longer have permission, or it no longer exists)';
export function requireChangedRows(result) {
  if (!result || result.error) return result;
  const rows = result.data;
  if (rows == null || (Array.isArray(rows) && rows.length === 0)) {
    return { data: null, error: { message: REFUSED_MESSAGE, code: 'NO_ROWS_CHANGED' } };
  }
  return result;
}

export async function deleteModel(id) {
  // The published results are public by link and the owner's right to delete
  // them depends on the model row, so they go first. Best effort: a model
  // that was never published has none.
  try { await deletePrecomputedResults(id); } catch { /* storage unavailable: still delete the model */ }
  return requireChangedRows(await supabase.from('sd_models').delete().eq('id', id).select('id'));
}

// Duplicates a model: its full model_json (equations, evidence, notes, goals,
// tests, reference modes, sub-models, layout and run settings all live inside
// it) plus its saved scenarios, which are a separate table (sd_scenarios).
//
// Copied: name + " (copy)", description, tags, model_json, saved scenarios
// (new ids, pointing at the copy, same order, name/description/overrides).
// Deliberately NOT copied: run history (sd_runs), versions (sd_model_versions),
// comments (sd_model_comments), scenario proposals (sd_scenarios rows with a
// proposal_status), interview sessions, collaborators, and the public/locked
// flags, so a copy is private, unlocked and starts at row_version 1.
//
// Scenarios are inserted one at a time, in order, so created_at keeps their
// order. If the model copy succeeds but some scenarios fail, the model is
// still returned with scenariosFailed set rather than being thrown away.
export async function duplicateModel(modelId, userId) {
  const { data: source, error } = await getModel(modelId);
  if (error || !source) return { data: null, error: error || new Error('Model not found') };
  const created = await supabase
    .from('sd_models')
    .insert({
      user_id: userId,
      name: `${source.name} (copy)`,
      description: source.description,
      model_json: source.model_json,
      tags: source.tags || [],
    })
    .select()
    .single();
  if (created.error || !created.data) return created;

  let scenariosCopied = 0;
  let scenariosFailed = 0;
  const { data: scenarios } = await getScenarios(modelId);
  for (const sc of scenarios || []) {
    if (sc.proposal_status != null) continue; // proposals stay with the original
    const { error: scError } = await createScenario(created.data.id, userId, sc.name, sc.overrides, sc.description ?? '');
    if (scError) scenariosFailed += 1; else scenariosCopied += 1;
  }
  return { ...created, scenariosCopied, scenariosFailed };
}

// Models shared with this user via sd_model_collaborators, excluding models
// they own themselves. No explicit collaborator filter in the query — RLS
// already restricts visible rows to "owned by me OR shared with me" (see
// docs/decisions/ADR-011-collaboration.md), so .neq('user_id', userId) is
// enough to isolate the "shared with me" half of that.
export async function getSharedModels(userId) {
  return supabase
    .from('sd_models')
    .select(`${LIST_COLUMNS}, user_id`)
    .neq('user_id', userId)
    .order('updated_at', { ascending: false });
}

// Public models — visible via the "sd_models: public read" RLS policy
// (001_sd_studio_tables.sql), which lets any authenticated user read rows
// with is_public = true. The caller's own are excluded: they already appear
// under "My Models", so the Public tab stays a discovery surface for models
// other people published rather than duplicating the user's own cards.
export async function getPublicModels(userId) {
  return supabase
    .from('sd_models')
    .select(`${LIST_COLUMNS}, user_id`)
    .eq('is_public', true)
    .neq('user_id', userId)
    .order('updated_at', { ascending: false });
}

// The set of model ids this user has invited collaborators to. RLS's
// "sd_model_collaborators: owner manages" policy already limits the rows to
// models the caller owns (an owner can always see their own models' invite
// rows — see ADR-011), so no explicit filter is needed. The UI uses the
// returned ids to put a "Shared" badge on the owner's own library cards.
export async function getCollaboratedModelIds() {
  const { data, error } = await supabase
    .from('sd_model_collaborators')
    .select('model_id');
  return { data: [...new Set((data || []).map(r => r.model_id))], error };
}

// ── Collaborators ─────────────────────────────────────────────────────────────
// See docs/decisions/ADR-011-collaboration.md. Invite is keyed by email
// (resolved against the invitee's own JWT claim at access time via RLS),
// not a looked-up user_id — there is no admin-API user search in this app.

export async function getCollaborators(modelId) {
  return supabase
    .from('sd_model_collaborators')
    .select('id, invited_email, role, created_at')
    .eq('model_id', modelId)
    .order('created_at', { ascending: true });
}

export async function inviteCollaborator(modelId, invitedByUserId, email, role = 'viewer') {
  return supabase
    .from('sd_model_collaborators')
    .insert({ model_id: modelId, invited_by: invitedByUserId, invited_email: email, role })
    .select()
    .single();
}

// The signed-in user's own collaborator role on a model ('editor' |
// 'viewer'), or null when they aren't invited. RLS only lets an invitee see
// their own invitation rows, so no email filter is needed here.
export async function getMyCollaboratorRole(modelId) {
  const { data } = await supabase.from('sd_model_collaborators').select('role').eq('model_id', modelId);
  const roles = (data || []).map(r => r.role);
  return roles.includes('editor') ? 'editor' : roles.includes('viewer') ? 'viewer' : null;
}

export async function updateCollaboratorRole(id, role) {
  return supabase
    .from('sd_model_collaborators')
    .update({ role })
    .eq('id', id)
    .select()
    .single();
}

export async function removeCollaborator(id) {
  return requireChangedRows(await supabase.from('sd_model_collaborators').delete().eq('id', id).select('id'));
}

// ── Runs ──────────────────────────────────────────────────────────────────────

// Run history for one model.
//
// Pages rather than truncating: the old hard-coded `.limit(50)` silently
// cut off an active model's history with nothing on screen saying so, so
// a run from last month simply was not there.
//
// `count: 'exact'` comes back on the same response (no extra round trip)
// and is what lets the UI say "50 of 212" rather than implying the list
// is complete. It is undefined when the caller does not ask for it (or
// when the server does not report it), and the UI treats that as
// "total unknown" rather than zero.
//
// `results` and `model_snapshot` are deliberately NOT selected: the
// results column is the full simulation time-series blob and the snapshot
// is the whole model, so fetching them per row would make this list
// query heavy. The row's own run is fetched on demand via getRun().
export async function getRuns(modelId, { limit = 50, offset = 0 } = {}) {
  return supabase
    .from('sd_runs')
    .select('id, run_label, run_at, engine_version, base_seed, experiment_config, notes, archived', { count: 'exact' })
    .eq('model_id', modelId)
    .order('run_at', { ascending: false })
    .range(offset, offset + limit - 1);
}

export async function getRun(runId) {
  return supabase
    .from('sd_runs')
    .select('*')
    .eq('id', runId)
    .single();
}

export async function createRun(runRecord) {
  return supabase
    .from('sd_runs')
    .insert(runRecord)
    .select()
    .single();
}

export async function deleteRun(runId) {
  return supabase
    .from('sd_runs')
    .delete()
    .eq('id', runId);
}

export async function updateRun(runId, updates) {
  // Only allows updating mutable fields and the once-settable narrative fields.
  const allowed = ['run_label', 'notes', 'archived', 'narrative_text', 'model_description_text', 'results', 'status'];
  const filtered = Object.fromEntries(Object.entries(updates).filter(([k]) => allowed.includes(k)));
  return supabase
    .from('sd_runs')
    .update(filtered)
    .eq('id', runId)
    .select()
    .single();
}

// Cross-model run search — the "where did that run go?" query.
//
// A run belongs to a model, but what a person remembers is usually the
// experiment ("the high-growth case from Tuesday"), not which model it
// belonged to. Before this, the only way to find a run was to already be
// inside the right model.
//
// The model name is deliberately NOT embedded in the query
// (`sd_models(name)`): an embedded resource turns the query into a join,
// and a model the user can no longer see would silently drop its runs
// out of the result. The caller resolves names from the model lists it
// already has.
//
// The search text is sanitised before it reaches PostgREST's `or()`
// filter, which uses commas and parentheses as its own syntax — an
// unescaped comma in the query would silently change the filter's
// meaning (or make the whole request fail) rather than search for what
// the user typed.
export async function searchRuns({ query = '', limit = 50 } = {}) {
  let q = supabase
    .from('sd_runs')
    .select('id, model_id, run_label, run_at, engine_version, base_seed, experiment_config, notes, archived')
    .order('run_at', { ascending: false })
    .limit(limit);

  const text = String(query || '').replace(/[,()%*\\]/g, ' ').replace(/\s+/g, ' ').trim();
  if (text) q = q.or(`run_label.ilike.*${text}*,notes.ilike.*${text}*`);

  return q;
}

// ── Model versions ────────────────────────────────────────────────────────────
// See docs/decisions/ADR-006-model-version-history.md. model_json and
// created_at are immutable (Postgres trigger); label is mutable.

export async function getModelVersions(modelId) {
  return supabase
    .from('sd_model_versions')
    .select('id, model_id, label, created_at')
    .eq('model_id', modelId)
    .order('created_at', { ascending: false });
}

export async function getModelVersion(id) {
  return supabase
    .from('sd_model_versions')
    .select('*')
    .eq('id', id)
    .single();
}

export async function createModelVersion(modelId, userId, label, modelJson) {
  return supabase
    .from('sd_model_versions')
    .insert({ model_id: modelId, user_id: userId, label, model_json: modelJson })
    .select()
    .single();
}

export async function renameModelVersion(id, label) {
  return supabase
    .from('sd_model_versions')
    .update({ label })
    .eq('id', id)
    .select()
    .single();
}

export async function deleteModelVersion(id) {
  return requireChangedRows(await supabase.from('sd_model_versions').delete().eq('id', id).select('id'));
}

// ── Scenarios ─────────────────────────────────────────────────────────────────

export async function getScenarios(modelId) {
  return supabase
    .from('sd_scenarios')
    .select('*')
    .eq('model_id', modelId)
    .order('created_at', { ascending: true });
}

export async function createScenario(modelId, userId, name, overrides = {}, description = '') {
  return supabase
    .from('sd_scenarios')
    .insert({ model_id: modelId, user_id: userId, name, overrides, description })
    .select()
    .single();
}

export async function updateScenario(id, updates) {
  return supabase
    .from('sd_scenarios')
    .update(updates)
    .eq('id', id)
    .select()
    .single();
}

export async function deleteScenario(id) {
  return supabase.from('sd_scenarios').delete().eq('id', id);
}

// ── Interview sessions ───────────────────────────────────────────────────────
// See docs/decisions/ADR-017-interview-elicitation.md. Owner-only (not
// shared via sd_model_collaborators like the tables above). transcript/
// extracted_state grow turn by turn via plain full-column overwrites —
// there is no merge-patch RPC, matching every other JSONB write in this file.

export async function getInterviewSessions(modelId) {
  return supabase
    .from('sd_interview_sessions')
    .select('id, model_id, active_strategy, status, formalised_at, created_at, updated_at')
    .eq('model_id', modelId)
    .order('updated_at', { ascending: false });
}

export async function getInterviewSession(id) {
  return supabase
    .from('sd_interview_sessions')
    .select('*')
    .eq('id', id)
    .single();
}

// The Design map's "unfinished Interview draft" banner needs the most recent
// session's draft and formalised state. Ordering by updated_at matches what
// InterviewDesigner resumes when the person clicks "Continue Interview".
export async function getLatestInterviewSession(modelId) {
  return supabase
    .from('sd_interview_sessions')
    .select('*')
    .eq('model_id', modelId)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
}

// The Interview's draft map for a collaborator (migration 028). Returns only
// the picture (extracted_state) of the latest session, never the transcript;
// the table itself stays owner-only. data is an array of 0 or 1 rows.
export async function getSharedInterviewDraft(modelId) {
  const { data, error } = await supabase.rpc('sd_shared_interview_draft', { p_model_id: modelId });
  if (error) return { data: null, error };
  return { data: Array.isArray(data) ? (data[0] || null) : (data || null), error: null };
}

// The library card's "Interview unfinished" label: every unformalised session
// of the signed-in owner (RLS keeps this owner-only). The caller decides which
// have real content, with interviewDraftSummary.
export async function getUnformalisedInterviewSessions() {
  return supabase
    .from('sd_interview_sessions')
    .select('id, model_id, extracted_state, updated_at')
    .is('formalised_at', null);
}

export async function markInterviewSessionFormalised(id) {
  return updateInterviewSession(id, { formalised_at: new Date().toISOString() });
}

export async function createInterviewSession(modelId, userId, strategy = 'reference_mode_first') {
  return supabase
    .from('sd_interview_sessions')
    .insert({ model_id: modelId, user_id: userId, active_strategy: strategy })
    .select()
    .single();
}

export async function updateInterviewSession(id, updates) {
  return supabase
    .from('sd_interview_sessions')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
}

export async function deleteInterviewSession(id) {
  return supabase.from('sd_interview_sessions').delete().eq('id', id);
}

// ── Platform roles ────────────────────────────────────────────────────────────
// See docs/decisions/ADR-012-platform-roles-and-feedback.md. `profiles` and
// `is_platform_admin()` are shared objects on this Supabase project (also
// used by the sibling DES Studio / Lens apps) — profiles.role is the sole
// source of platform role (admin vs. user), separate from model-level
// owner/editor/viewer access in sd_model_collaborators. Every auth user
// already has a profiles row via the project's existing signup trigger, so
// this lookup should never legitimately come back empty.
//
// The display name is also a shared-column read: `display_name` is Lens's
// editable field (sparky100/lens, `profiles.display_name`) and `full_name` is
// DES Studio's, so either may be populated depending on which sibling app the
// user's account was set up through. We read both and prefer `display_name`.

export function normalizeProfileRole(role) {
  return role === 'admin' ? 'admin' : 'user';
}

export async function getProfile(userId) {
  const { data, error } = await supabase
    .from('profiles')
    .select('id, role, display_name, full_name, initials, color')
    .eq('id', userId)
    .single();
  if (error || !data) return { data: null, error, isAdmin: false, displayName: null, initials: null, color: null };
  return {
    data,
    error: null,
    isAdmin: normalizeProfileRole(data.role) === 'admin',
    displayName: data.display_name || data.full_name || null,
    // Shared avatar identity — the same initials/colour Lens, flow and
    // Compass draw for this user, so one person looks the same everywhere.
    initials: data.initials || null,
    color: data.color || null,
  };
}

// ── Platform config (admin only) ────────────────────────────────────────────
// `platform_config` is another shared, project-wide table (not app-scoped —
// unlike `feedback`, there's a single key='llm' row read by the one shared
// llm-proxy edge function regardless of which app's admin last saved it).
// See docs/decisions/ADR-013-shared-llm-proxy-and-platform-config.md. Reads
// are gated by the same is_platform_admin() RLS used throughout this file;
// a non-admin calling getPlatformConfig simply gets no row back.

export async function getPlatformConfig(key) {
  const { data, error } = await supabase
    .from('platform_config')
    .select('value')
    .eq('key', key)
    .single();
  if (error && error.code !== 'PGRST116') throw error; // PGRST116 = not found
  return data?.value ?? null;
}

export async function setPlatformConfig(key, value, userId) {
  const { error } = await supabase
    .from('platform_config')
    .upsert({ key, value, updated_by: userId, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) throw error;
  return { ok: true };
}

// admin_audit_log / log_admin_action() are also shared and already live —
// best-effort only, a logging hiccup should never block the actual config
// save that triggered it.
export async function logAdminAction(action, targetId = null, targetKey = null, oldValue = null, newValue = null) {
  const { error } = await supabase.rpc('log_admin_action', {
    p_action: action,
    p_target_id: targetId,
    p_target_key: targetKey,
    p_old_value: oldValue != null ? String(oldValue) : null,
    p_new_value: newValue != null ? String(newValue) : null,
  });
  if (error) throw error;
  return { ok: true };
}

// ── Feedback ──────────────────────────────────────────────────────────────────
// `feedback` is a table shared across every app on this Supabase project
// (des-studio, lens, loop) — app_name partitions rows so each app's
// admin panel only sees its own. Users can only insert their own rows (RLS);
// reading/triaging is restricted to admins via is_platform_admin().

const FEEDBACK_APP_NAME = 'loop';

export async function submitFeedback({ category, message, userId, accountEmail, replyEmail, appVersion, pageContext }) {
  return supabase
    .from('feedback')
    .insert({
      category, message,
      user_id: userId,
      account_email: accountEmail || null,
      reply_email: replyEmail?.trim() || null,
      app_version: appVersion || null,
      page_context: pageContext || null,
      app_name: FEEDBACK_APP_NAME,
    })
    .select()
    .single();
}

// Admin-only — returns empty (not an error) for non-admins, since RLS simply
// filters the rows rather than rejecting the query.
export async function getFeedback() {
  return supabase
    .from('feedback')
    .select('id, created_at, category, message, account_email, reply_email, status, app_version, page_context')
    .eq('app_name', FEEDBACK_APP_NAME)
    .order('created_at', { ascending: false });
}

export async function updateFeedbackStatus(id, status) {
  return supabase
    .from('feedback')
    .update({ status })
    .eq('id', id)
    .eq('app_name', FEEDBACK_APP_NAME)
    .select()
    .single();
}

// ── Admin: users and usage ───────────────────────────────────────────────────
// Read-only views for Admin → Users / Usage. get_admin_app_usage() is Loop's
// own (supabase/migrations/010_admin_app_usage.sql); get_signup_counts() is
// the shared one Flow's and Lens's panels already use. Both raise for
// non-admins.

export function mapAdminUsageRow(row) {
  return {
    id: row.id,
    email: row.email || '',
    role: row.role || 'user',
    plan: row.plan || 'free',
    suspended: !!row.suspended,
    signupAt: row.signup_at || null,
    lastActiveAt: row.last_active_at || null,
    loopModels: Number(row.loop_models ?? 0),
    loopRuns: Number(row.loop_runs ?? 0),
    loopRuns30d: Number(row.loop_runs_30d ?? 0),
    loopLastActiveAt: row.loop_last_active || null,
    flowModels: Number(row.flow_models ?? 0),
    lensProjects: Number(row.lens_projects ?? 0),
  };
}

export async function getAdminAppUsage() {
  const { data, error } = await supabase.rpc('get_admin_app_usage');
  if (error) return { data: [], error };
  return { data: (data || []).map(mapAdminUsageRow), error: null };
}

export async function getSignupCounts(days = 30) {
  const { data, error } = await supabase.rpc('get_signup_counts', { p_days: days });
  if (error) return { data: [], error };
  return { data: (data || []).map(r => ({ day: r.day, count: Number(r.count) })), error: null };
}

// Sends a test sign-up notification email (shared notify-new-signup edge
// function; admin-only there). Returns { ok, to } or { ok: false, error }.
export async function sendTestSignupEmail() {
  const { data, error } = await supabase.functions.invoke('notify-new-signup', { body: { test: true } });
  if (error) {
    let detail = error.message;
    try { const body = await error.context?.json?.(); if (body?.error) detail = body.error; } catch { /* keep message */ }
    return { ok: false, error: detail };
  }
  return data?.ok ? { ok: true, to: data.to } : { ok: false, error: data?.error || 'Unknown error' };
}
