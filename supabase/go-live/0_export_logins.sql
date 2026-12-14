-- BIOMOTOR go-live, step C4: read the logins of the OLD LIVE project, to copy them into the new production project.
-- Run in the SQL Editor of the OLD LIVE project. It ONLY READS (one select). Nothing in live changes.
-- Then: set the result limit to "No limit" (or the largest), Export > Download CSV, and put the file path in .env
-- as LOGINS_FILE. The file holds password HASHES (not passwords) and emails: keep it private, never in git or chat,
-- and delete it after the go-live. copy-logins.mjs checks that no row is missing (column "total").
select
  jsonb_build_object(
    'u', jsonb_build_object(
      'id', u.id, 'email', u.email, 'encrypted_password', u.encrypted_password,
      'email_confirmed_at', u.email_confirmed_at, 'raw_app_meta_data', u.raw_app_meta_data,
      'raw_user_meta_data', u.raw_user_meta_data, 'created_at', u.created_at, 'aud', u.aud, 'role', u.role),
    'i', coalesce((select jsonb_agg(jsonb_build_object(
            'id', i.id, 'provider_id', i.provider_id, 'provider', i.provider, 'identity_data', i.identity_data,
            'last_sign_in_at', i.last_sign_in_at, 'created_at', i.created_at))
          from auth.identities i where i.user_id = u.id), '[]'::jsonb)
  )::text as login,
  count(*) over () as total
from auth.users u
where u.deleted_at is null
  and coalesce(u.is_anonymous, false) = false
order by u.created_at;
