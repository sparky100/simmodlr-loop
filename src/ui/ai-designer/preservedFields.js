// Fields Describe mode doesn't generate or edit — populated elsewhere
// (canvas Inspector, the Interview tab) — that must survive a Describe
// edit untouched even though the LLM's response never mentions them.
// prompts.js's CRITICAL RULES ask the LLM to always return these as empty
// arrays, but that's a best-effort prompt instruction, not a guarantee —
// restorePreservedFields is the deterministic backstop: it unconditionally
// overwrites these fields with the pre-edit model's values, regardless of
// what the LLM actually returned, fabricated or not, so a model with real
// evidence/assumptions/reference modes can never lose them to a
// hallucinated or copied-through value.
//
// Kept in its own file (rather than inline in AIDesigner.jsx) so it can be
// unit-tested without pulling in AIDesigner.jsx's import chain down to
// llm/apiClient.js -> db/supabase.js, which calls createClient() at module
// load time and throws in a test environment with no VITE_SUPABASE_URL set.
//
// "outputGroups" (the Run settings' named, ordered output sections) belongs
// here for the same reason as the rest: the LLM is never asked to curate
// outputs, so an edit that returns an empty array must not wipe a report's
// section order. It is not something the model builder legitimately proposes,
// unlike subModels below.
// "headlineOutputs" (the chosen At-a-glance figures) is the same kind of
// display curation: separate from the Outputs list, and never the LLM's to
// rewrite.
export const PRESERVED_FIELDS = ['referenceModes', 'evidence', 'assumptions', 'backingLinks', 'loopNames', 'tests', 'outputGroups', 'headlineOutputs', 'openQuestions', 'provenance'];

export function restorePreservedFields(candidateModel, sourceModel) {
  let restored = { ...candidateModel };
  for (const key of PRESERVED_FIELDS) restored[key] = sourceModel[key];
  // "subModels" (ADR-024) is deliberately NOT in PRESERVED_FIELDS above:
  // those fields are ones the LLM is instructed to always return empty (see
  // prompts.js's CRITICAL RULES) — it never legitimately contributes to
  // them, so unconditionally overwriting from sourceModel is always
  // correct. subModels is different: the LLM DOES legitimately propose
  // fresh groupings itself when generating or growing a complex model (same
  // CRITICAL RULES), so a blanket overwrite would silently discard that —
  // including for a brand-new model, where sourceModel has no subModels yet
  // and blanket-restoring "nothing" would erase the LLM's own proposal.
  // Only restore when the source model ALREADY had real sub-models to
  // protect: an edit to an already-organized model shouldn't let the LLM
  // silently drop or rewrite a registry it wasn't asked to touch, but a
  // fresh/ungrouped source (including "no model yet") keeps whatever the
  // LLM itself returned.
  //
  // This does NOT cover each variable's own "subModelId" (which sub-model a
  // stock/flow/auxiliary/constant belongs to) — that lives inside the
  // stocks/flows/auxiliaries/constants arrays themselves, which the LLM
  // legitimately edits, so it can't be preserved by a blanket whole-array
  // overwrite the way subModels/PRESERVED_FIELDS are. Reproducing it
  // correctly on an edit relies on prompts.js's best-effort "preserve every
  // existing element exactly as-is" instruction (see buildAIDesignerPrompt's
  // EDITING RULES) — the same "not a guarantee" caveat as everything else in
  // this file's doc comment above, a known, accepted limitation rather than
  // something this backstop attempts to close.
  // "layoutHints" (layout stream A1) is the sub-model lane order the diagram
  // starts from. A Describe edit keeps the existing order; a brand-new model
  // keeps whatever the LLM proposed, the same rule as subModels above.
  if (sourceModel.layoutHints) restored.layoutHints = sourceModel.layoutHints;
  if (Array.isArray(sourceModel.subModels) && sourceModel.subModels.length > 0) {
    restored.subModels = sourceModel.subModels;
    restored = restorePortFlags(restored, sourceModel);
  }
  return restored;
}

// ADR-042 port flags. With the sub-model registry (and so each "interface":
// "declared") restored above, a variable the LLM returned without its
// "port" flag would leave a declared sub-model with a missing port and a
// burst of boundary warnings the user didn't cause. So a variable that is
// still the same element in the same sub-model gets its port flag back.
// One the LLM moved to another sub-model, or deleted, is left alone.
function restorePortFlags(candidateModel, sourceModel) {
  const sourcePorts = new Map();
  for (const key of ['stocks', 'flows', 'auxiliaries', 'constants']) {
    for (const v of sourceModel[key] || []) {
      if (v && v.port) sourcePorts.set(v.id, v);
    }
  }
  if (sourcePorts.size === 0) return candidateModel;
  const restored = { ...candidateModel };
  for (const key of ['stocks', 'flows', 'auxiliaries', 'constants']) {
    if (!Array.isArray(candidateModel[key])) continue;
    restored[key] = candidateModel[key].map(v => {
      const src = v && sourcePorts.get(v.id);
      if (!src || v.port === src.port || (v.subModelId ?? null) !== (src.subModelId ?? null)) return v;
      return { ...v, port: src.port };
    });
  }
  return restored;
}
