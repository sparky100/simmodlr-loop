# Design Model panel navigation

Coverage omits feedback-loop backing grades and the feedback-loop type option.
Other coverage types retain their backing-status filters. Shared evidence target
pickers, loop detection, and model analysis still include feedback loops.

Coverage items, resolvable Health warnings, and Readability findings open the
shared Focus dialog. The Model panel and authoring canvas stay mounted. The
return button names the originating section; Escape also returns. Expanded
sections, warning groups, coverage filters, scroll offsets, keyboard focus,
canvas selection, view preferences, and viewport survive exploration.

Health resolves exact, unique warning owners and causal relationships against
the current model. Missing, ambiguous, and model-wide targets remain explanatory.
Formula editing uses the existing Details editor within Focus, with Back to Focus
and the section return still available.

Sub-models show their name, member count, and open/declared interface summary.
Explore in Focus opens that group's members and immediate incoming/outgoing
relationships. Outside variables are labelled. Refocusing on a variable retains
the sub-model context and offers Show sub-model. Empty groups remain returnable.

These are temporary UI views: no schema, simulation, saved-position, pin, or
Batch 15A/15B geometry changes are required.

## Mechanism-led loop browser

Loops starts with author-named mechanisms (`model.loopNames`) and important
loops from a run. Naming is explicit; path length never implies importance.
The former exhaustive list is under Advanced, with 25 rows per page and an
explicit incomplete-catalogue notice when enumeration reaches its cap. The
outer Loops section no longer advertises the catalogue count as its main badge.

Targeted exploration enumerates only circuits through the chosen variable.
This avoids hiding a sector merely because another sector exhausted the global
cap first. Named paths resolve directly from their stable edge identities, so
they can survive outside the capped catalogue without new model fields. An
unresolvable name stays visible with an explanation rather than attaching it
to a different path. Full-analysis-only delay paths require their run's analysis
when their stable edge identity cannot be reconstructed from the Design graph.

Completed whole-model full analyses update the Design ranking through a
run-scoped subscription, including loops outside the structural catalogue.
Output-specific results do not replace whole-model importance. Source structure
is checked before reusing full results, and older-run rankings remain labelled.
Selecting an explored path can inspect and name it even when absent from the
global search. Model/Variable tab switching retains exploration and pagination.
