# ADR-045 — Model Comments: Threads Anchored to What They Discuss

**Status:** Accepted
**Date:** October 2026
**Builds on:** ADR-011 (named collaborators), ADR-023 (optimistic concurrency), ADR-039 (published simulators)
**Analysis:** `collaboration/model-comments-and-proposals.md` (project files)

## Context

A viewer can read and run a model but cannot say anything about it, and an editor can only change it. Disagreement happens in email, away from the number it is about. Loop already models disagreement as a property (an assumption's `contested` flag and confidence) but has nowhere for the disagreement itself to live. ADR-011 deliberately left out live co-editing and this ADR does not change that: the aim is review, not co-authoring.

## Decision

### Comments live in their own table, not in `model_json`

`sd_model_comments` (migration 020). Three reasons, any one enough:

- Only owners and editors can write `sd_models`; viewers, the main commenters, cannot.
- Every model save is a compare-and-swap on `row_version` (ADR-023); a comment stored in the model would make every comment a possible save conflict for the editor.
- Anything in `model_json` is public once the model is published (ADR-039) and travels with copies and exports.

### Threads are anchored by id, with a name snapshot

A thread is about a `variable`, `assumption`, `evidence` record, `causal_link`, `scenario`, `proposal`, or the `model` as a whole. The anchor is the target's id, so a rename never orphans a thread (the reason ADR-039 chose ids too). `anchor_label` keeps the name at the time of writing, so a thread about a deleted target still reads, and is shown as detached.

A thread is a root comment plus replies, one level deep. Replies take their anchor from the root. A `challenge` is a root comment that disputes an assumption, evidence record, variable or link; it is what feeds the "open challenges" display. A challenge never sets the assumption's `contested` flag by itself: that flag lives in the model and is the owner's judgement, so the UI offers a one-click prompt instead.

### Who may do what

One helper, `sd_comment_role(model_id)`, returns owner, editor, viewer or nothing, and is used by every policy and by the guard trigger so they cannot drift (the same reasoning as `sd_is_collaborator`).

| Action | Who |
|---|---|
| Read | owner, any collaborator |
| Comment, reply | owner, any collaborator (viewers included) |
| Edit text | the author only, while they still have access |
| Resolve or reopen a thread | owner, an editor, or the thread's author |
| Delete | the author, or the owner |

A BEFORE trigger enforces what policies cannot express because it depends on which columns changed: identity and email come from the session, never the client; a reply must point at a root on the same model; structure and anchor are immutable; only the author changes text; only a root has a status; `resolved_by` and `resolved_at` are set by the database.

Comments are allowed on locked and view-only models: locking protects the model, not the discussion. A removed collaborator's old comments stay but they can no longer change them. Everyone with access sees every comment; a private owner-only channel would double the policy set and is not built.

### Smaller choices

- `model_row_version` is stored when a comment is written so a thread can say it was written against an older version. It is informational; comments are never tied to a version.
- Bodies are plain text, up to 4000 characters, and must be rendered as text, never HTML.
- Comments stay behind when a model is copied or exported.
- No notifications in this release. The UI shows open counts (Overview, library); email would need an edge function and is a separate decision.
- No comments on the published simulator: it has no accounts, so a comment there would be an anonymous write to the owner's data.

## Consequences

**Good:** comments never cause a save conflict, never reach the published payload, and need no engine change. Viewers become useful reviewers.

**Trade-offs:**
- The row security and trigger cannot be exercised by the Vitest suite (it mocks Supabase). Before applying migration 020 to the shared project, verify with four real sessions: owner, editor, viewer and a non-collaborator (ADR-011's caveat applies in full).
- Without notifications a comment can sit unseen until the owner opens the model.
- The shared Supabase project also serves two other apps; the table is `sd_`-prefixed and touches nothing shared.

## Build order

1. Data: migration 020, `src/db/comments.js`, pure thread helpers, this ADR.
2. UI: `CommentThread` and entry points on the inspector, assumption and evidence cards and scenario panel; challenge badges; a Discussion card on the Overview.
3. Proposals as scenarios with a status (ADR to follow), then the review screen.

## Addendum (2026-12-29): comments on the Interview's draft map

Collaborators could not see the Interview draft (`sd_interview_sessions` is
owner-only, migrations 006 and 023), so nothing there could be discussed until
the owner built the model. Two additions:

- **Migration 028** adds `sd_shared_interview_draft(model_id)`, a security
  definer function returning only `extracted_state`, `updated_at` and
  `formalised_at` of the model's latest session, to anyone with access to the
  model (the `sd_comment_role` test). No policy was added to the table, so the
  transcript stays private and nothing is writable. Non-owners see the draft
  read only (`SharedInterviewDraft.jsx`).
- **Migration 029** adds anchor types `draft_element` (the element's id in the
  draft) and `draft_group` (the section name). Same table, same rules. Counts
  show on map nodes and section chips; the owner sees them too, and the
  threads listed under "Comments from collaborators" in the draft panel.

Known limits: a section thread is tied to the section name, so renaming a
section orphans it (the label still reads); threads are not re-anchored when
the draft is built into a model; links and the draft's assumptions or
reference modes cannot be commented on.
