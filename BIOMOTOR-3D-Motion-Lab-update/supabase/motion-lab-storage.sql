-- BIOMOTOR 3D Motion Lab — storage for live camera clips
-- Run once in Supabase → SQL Editor. Phones upload the video they recorded during a live session;
-- the main screen downloads it and deletes it straight away (clips are then saved with the result on that device).
insert into storage.buckets (id, name, public, file_size_limit)
values ('motion-lab', 'motion-lab', false, 104857600)   -- private bucket, 100 MB per clip
on conflict (id) do nothing;

create policy "motion-lab: signed-in users upload"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'motion-lab');

create policy "motion-lab: signed-in users read"
  on storage.objects for select to authenticated
  using (bucket_id = 'motion-lab');

create policy "motion-lab: signed-in users delete"
  on storage.objects for delete to authenticated
  using (bucket_id = 'motion-lab');
