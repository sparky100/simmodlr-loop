# Causal-link basis

The Basis column and Link Inspector describe current formula support, not the
historical origin of an arrow. Equation dependencies list all supported formula
locations: flow/auxiliary equations, stock initial equations and their per-element
overrides. The engine parser establishes the dependency; tokenizer offsets
highlight exact variable references, excluding function names and subscript labels.
Open formula in Details expands the destination card and focuses the relevant
editor, selecting its first source reference. All occurrences are highlighted in
the inspector.

## Provenance limitation

`syncCausalLinksForEquation` adds missing links but deliberately never removes
unsupported links. Manual creation (`onConnect`, drop-connect and patterns) writes
the same `{ id, fromId, toId, polarity }` shape as equation synchronisation.
Neither records provenance. Validator W22 already documents this ambiguity.

Consequently, a supported arrow is **Equation dependency** regardless of how it
was first drawn. An unsupported arrow into a parsed flow/auxiliary formula is
**Check relationship**, following the existing W22 scope, with an explanation
that it may be manual or outdated. Missing endpoints also need checking.
Conceptual targets without a direct equation check, empty formulas and parse
failures are **Unverified relationship** rather than a false inconsistency.
**Manual relationship** cannot be asserted reliably for existing data;
there is no ID-prefix heuristic, inferred history or JSON schema change. A future
provenance feature needs an explicit product/schema decision and an unknown state
for existing arrows. AI-generated models, edits and imports now carry a separate
top-level `provenance` map (`src/engine/provenance.js`) recording origin,
stated/inferred basis and review status; it is independent of this
formula-support Basis and does not retro-tag existing arrows.

## Details → Causal Links

The Details category lists existing arrows; opening it never synchronises or
regenerates links. From/To searches, relationship polarity and status filters
combine independently. Desktop and mobile use collapsed, expandable form entries,
with named endpoints, relationship type and status in the header. Only expanded
entries mount the existing editing controls. Expansion is keyed by link ID and
survives filtering; ordering follows the saved model.

Status keeps structure ahead of evidence: a reliable structural mismatch says
**Check relationship** even with attached evidence. Otherwise **Supported**
means a live evidence or assumption record is attached; **Needs evidence**
means neither is attached. These are coverage labels, not validation verdicts.
Unknown equation consistency stays neutral and is explained separately in Basis.

Expanding reuses the existing link inspector fields and backing-record controls;
Show in Design is a secondary action inside the form. The header's trash icon
uses the shared confirmation dialog and the normal model change/history/save
path. It removes only the arrow and its backing attachments, preserving formulas,
shared evidence/assumption records and other links. There is no generated-link
deletion restriction today. Editing the destination formula or explicitly
rebuilding/importing links can recreate a deleted equation-derived arrow; the
confirmation explains this existing behaviour.

Show in Design reuses the canvas focus handoff, selects the relationship and fits
its visible endpoints. Existing satellite-constant styling remains: a docked
constant represents its relationship through its attached chip rather than a
separate curve. Missing endpoints disable this navigation.
