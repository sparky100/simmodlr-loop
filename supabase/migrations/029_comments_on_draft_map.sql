-- Comments on the Interview's draft map: on one element, or on a whole
-- section. Same table, same rules (migration 020); only the list of things a
-- thread can be about grows.
--
-- anchor_id is the element's id inside the interview draft, or the section
-- name. anchor_label keeps the name for display, so a thread still reads
-- after the draft changes.

alter table sd_model_comments drop constraint if exists sd_model_comments_anchor_type_check;
alter table sd_model_comments add constraint sd_model_comments_anchor_type_check
  check (anchor_type in
    ('model','variable','assumption','evidence','causal_link','scenario','proposal',
     'draft_element','draft_group'));
