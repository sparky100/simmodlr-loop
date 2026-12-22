// One element-naming convention shared by every prompt that builds or edits a
// model (Describe, Add equations, equations-only patches, Interview and the
// prompt pack / MCP skill).
//
// The name is what a modeller reads on the canvas, in the Inspector, in the
// documentation and in equations. Human-readable names with spaces are the
// best default: they read like the system being modelled and the equation
// parser already supports quoted names. snake_case is still understood for
// older models and imported files, so existing names are never rewritten
// unless the person asks for a rename.
//
// Pure and dependency-free so prompts, the MCP bundle and the Describe
// helpers can all share the same wording.

export function elementNamingRules() {
  return `- Element naming — one consistent convention for every stock, flow, auxiliary, constant, table function, subscript range and sub-model:
  * For a NEW model, use short, human-readable names in sentence case with ordinary words separated by single spaces: capitalise the first word and proper nouns only, e.g. "Injury status", "Base loss fraction", "Injury loss fraction", "Stamina", "Population", "Birth rate". Never use snake_case, camelCase, underscores, type prefixes ("stock_", "flow_", "const_") or invented abbreviations in a new element's "name".
  * A "name" is what people see; "id" is an internal key and may stay slug-like (co_injury_loss_fraction). In equations, refer to an element by its exact "name": a name with spaces or punctuation is written in double quotes exactly as defined ("Base loss fraction"), never with underscores or different capitals; a name made of letters and digits only may be written bare (Population).
  * When editing an existing model, preserve every existing element's "name" and capitalisation verbatim, even if it uses snake_case or another style, unless the user explicitly asks to rename it. For any NEW element added to an existing model, match that model's prevailing naming style so the model stays consistent: spaced sentence-case names if its existing names mostly use spaces, or snake_case only if its existing names consistently use snake_case. If the model is mixed or has only single-word names, use the human-readable spaced style. Never mix naming conventions within one model where you can avoid it.`;
}
