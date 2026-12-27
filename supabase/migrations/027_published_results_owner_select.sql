-- published-results bucket: let an owner see the files under their own models.
--
-- 019 gave owners insert, replace and delete, but no select. Listing a folder
-- (to find the files to remove when a simulator is unpublished or switched
-- off) and deleting by name both need the rows to be visible to the caller,
-- so without this the client's clean-up would find nothing and silently
-- remove nothing. Visitors are unaffected: the bucket is public and files are
-- served by URL without a policy.

drop policy if exists "published-results: owner reads" on storage.objects;
create policy "published-results: owner reads"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'published-results'
    and (storage.foldername(name))[1] in (
      select m.id::text from public.sd_models m where m.user_id = auth.uid()
    )
  );
