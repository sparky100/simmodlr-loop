-- Record when an Interview draft was accepted into the model through Describe.
-- Until this is set, the Design map can point the person back to their saved
-- Interview draft; a session continues to clear it when new turns are added.

alter table sd_interview_sessions
  add column if not exists formalised_at timestamptz;
