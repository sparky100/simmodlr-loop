import { supabase } from './supabase.js';
import { RESULTS_BUCKET, resultPath, gzipJson, gunzipJson } from '../ui/published/precomputed.js';

// Published simulators — a public, interactive view of one model at a
// stable URL.
//
// Two very different reads happen here, and keeping them apart is the
// whole security design:
//
//   getPublishedSimulator(id)  — the PUBLIC read. Anyone, including an
//     anonymous visitor, can load an enabled simulator. It goes through the
//     get_published_simulator() RPC (migration 011), which is the only
//     public read path — the table itself has no anon select policy, so
//     nothing can be enumerated and a disabled simulator cannot be
//     fetched even with its id.
//
//   getSimulatorSettings(id) / saveSimulatorSettings(...) — the OWNER's
//     read and write of their own simulator's settings, through the table
//     directly. The RLS policy allows the model's owner and nobody else.

const TABLE = 'sd_published_simulators';
const SETTINGS_COLUMNS = 'model_id, title, description, exposed_params, exposed_outputs, headline_outputs, exposed_scenarios, public_notes, include_evidence, offer_downloads, enabled, created_at, updated_at';

/**
 * Loads a published simulator's public payload.
 *
 * Returns { data, error }. `data` is null when there is no enabled
 * simulator for that id — which is the answer for both "never published"
 * and "published then switched off", and is deliberately the same answer,
 * so the public page cannot tell a stranger that an id exists.
 */
export async function getPublishedSimulator(modelId) {
  const { data, error } = await supabase.rpc('get_published_simulator', { p_model_id: modelId });
  if (error) return { data: null, error };
  return { data: data || null, error: null };
}

/**
 * The owner's own simulator settings for a model, or null if it has never
 * been published.
 */
export async function getSimulatorSettings(modelId) {
  const { data, error } = await supabase
    .from(TABLE)
    .select(SETTINGS_COLUMNS)
    .eq('model_id', modelId)
    .maybeSingle();
  if (error) return { data: null, error };
  return { data: data || null, error: null };
}

/**
 * Creates or updates the owner's simulator settings for a model.
 *
 * The exposed lists are stored as variable IDs. An empty list is a
 * deliberate choice by the owner ("expose nothing, just show the
 * behaviour"), not "not configured yet" — the caller decides what an
 * empty list means, and the default the UI writes is the full set.
 *
 * `exposedScenarios` holds the ids of the model's saved scenarios that
 * are published as cases — ids, not copies, so editing a scenario in the
 * app changes the published case with it.
 *
 * `publicNotes` is the "About this model" text a visitor reads (migration
 * 017). It is written for the client, separate from the Overview notes,
 * which are never sent. Empty means nothing is shown. `includeEvidence`
 * publishes the evidence (migration 014) — off unless the owner turns it on.
 * `offerDownloads` lets visitors download the documentation and the case
 * comparison — on unless the owner turns it off.
 */
export async function saveSimulatorSettings(modelId, settings = {}) {
  const row = {
    model_id: modelId,
    title: settings.title || '',
    description: settings.description || '',
    exposed_params: settings.exposedParams || [],
    exposed_outputs: settings.exposedOutputs || [],
    headline_outputs: settings.headlineOutputs || [],
    exposed_scenarios: settings.exposedScenarios || [],
    public_notes: settings.publicNotes || '',
    include_evidence: settings.includeEvidence === true,
    offer_downloads: settings.offerDownloads !== false,
    enabled: settings.enabled !== false,
  };
  const { data, error } = await supabase
    .from(TABLE)
    .upsert(row, { onConflict: 'model_id' })
    // The same columns getSimulatorSettings reads. exposed_scenarios was
    // missing here, so the panel rebuilt its draft after publishing with
    // no cases — and the next Save wrote that empty list back.
    .select(SETTINGS_COLUMNS)
    .single();
  if (error) return { data: null, error };
  // Switched off: the stored results are public by link, so they go too.
  // Switching on again stores a fresh set.
  if (row.enabled === false) {
    const files = await deletePrecomputedResults(modelId);
    if (files.error) return { data: null, error: files.error };
    await supabase.from(TABLE).update({ results_fingerprint: null }).eq('model_id', modelId);
  }
  return { data, error: null };
}

/**
 * Removes the owner's simulator for a model — the same as switching it
 * off, but leaves no row behind.
 */
export async function deleteSimulatorSettings(modelId) {
  // Files first: if they cannot be removed the row stays, so the owner can
  // try again, rather than leaving numbers behind with nothing pointing at them.
  const files = await deletePrecomputedResults(modelId);
  if (files.error) return { error: files.error };
  const { error } = await supabase
    .from(TABLE)
    .delete()
    .eq('model_id', modelId);
  return { error };
}

/**
 * The public URL for a model's simulator.
 *
 * Built from the current origin so it works on a preview deployment as
 * well as production — a link that only resolves on one host is a link
 * that gets pasted into the wrong place.
 */
export function simulatorUrl(modelId, origin) {
  const base = origin || (typeof window !== 'undefined' ? window.location.origin : '');
  return `${base}/s/${modelId}`;
}

/**
 * The embed snippet for a model's simulator.
 *
 * An iframe rather than a script tag: the simulator is a full page with
 * its own styles, and a script embed would have to inject them into the
 * host's DOM — which is how a third-party widget ends up breaking the
 * site it is embedded in. The iframe also means the host page cannot see
 * anything inside it.
 */
export function simulatorEmbedSnippet(modelId, origin, { width = '100%', height = 640 } = {}) {
  const url = simulatorUrl(modelId, origin);
  return `<iframe src="${url}" width="${width}" height="${height}" style="border:1px solid #ccc;border-radius:6px" title="Loop model simulator" loading="lazy"></iframe>`;
}

/**
 * Stores a model's precomputed runs (migration 019): one gzipped file per run
 * in the results bucket, then the fingerprint they were made from. The page
 * uses them only while its own fingerprint still matches this one. The
 * previous set stays in the bucket until the owner publishes again, so an
 * owner who unpublishes is not left with nothing to fall back on.
 *
 * `files` is [{ key, value }], one per run ('baseline' or a case id).
 */
export async function savePrecomputedResults(modelId, fingerprint, files) {
  for (const { key, value } of files) {
    const blob = await gzipJson(value);
    const { error } = await supabase.storage
      .from(RESULTS_BUCKET)
      .upload(resultPath(modelId, fingerprint, key), blob, { upsert: true, contentType: 'application/gzip' });
    if (error) return { error };
  }
  const { error } = await supabase.from(TABLE).update({ results_fingerprint: fingerprint }).eq('model_id', modelId);
  return { error: error || null };
}

/**
 * Deletes every stored result file of a model from the public bucket
 * (<model id>/<fingerprint>/<run>.json.gz). Used when the simulator is
 * unpublished, switched off, or its model is deleted, because the bucket is
 * public and the files would otherwise stay readable by anyone with the link.
 */
export async function deletePrecomputedResults(modelId) {
  const bucket = supabase.storage.from(RESULTS_BUCKET);
  const paths = [];
  const { data: sets, error: listError } = await bucket.list(modelId, { limit: 1000 });
  if (listError) return { error: listError };
  for (const entry of sets || []) {
    const { data: files, error } = await bucket.list(`${modelId}/${entry.name}`, { limit: 1000 });
    if (error) return { error };
    for (const f of files || []) paths.push(`${modelId}/${entry.name}/${f.name}`);
  }
  if (paths.length === 0) return { error: null };
  const { error } = await bucket.remove(paths);
  return { error: error || null };
}

/**
 * The stored runs for a fingerprint, keyed by run, or null when any file is
 * missing or unreadable — the page then runs the model live.
 */
export async function loadPrecomputedResults(modelId, fingerprint, keys) {
  const out = {};
  try {
    for (const key of keys) {
      const { data } = supabase.storage.from(RESULTS_BUCKET).getPublicUrl(resultPath(modelId, fingerprint, key));
      const res = await fetch(data.publicUrl);
      if (!res.ok) return null;
      out[key] = await gunzipJson(await res.blob());
    }
  } catch {
    return null;
  }
  return out;
}
