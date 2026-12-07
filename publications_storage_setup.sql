-- Выполнить один раз в Supabase -> SQL Editor, если bucket posts-images ещё не создан.
-- Публичное чтение фотографий; загрузка и удаление доступны только администраторам.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('posts-images', 'posts-images', true, 8388608, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = true, file_size_limit = 8388608,
allowed_mime_types = array['image/jpeg','image/png','image/webp'];

drop policy if exists "Public can view post images" on storage.objects;
create policy "Public can view post images" on storage.objects
for select to anon, authenticated using (bucket_id = 'posts-images');

drop policy if exists "Admins upload post images" on storage.objects;
create policy "Admins upload post images" on storage.objects
for insert to authenticated with check (
  bucket_id = 'posts-images' and (select public.is_admin())
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists "Admins delete post images" on storage.objects;
create policy "Admins delete post images" on storage.objects
for delete to authenticated using (bucket_id = 'posts-images' and (select public.is_admin()));
