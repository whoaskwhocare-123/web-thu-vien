create extension if not exists pgcrypto with schema extensions;

create table if not exists public.allowed_signup_domains (
  domain text primary key check (domain = lower(domain) and position('@' in domain) = 0)
);

insert into public.allowed_signup_domains (domain)
values ('school.edu.vn'), ('student.school.edu.vn')
on conflict (domain) do nothing;

revoke all on public.allowed_signup_domains from anon, authenticated;

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null,
  email text not null unique,
  role text not null default 'bandoc' check (role in ('bandoc', 'thuthu', 'admin')),
  status text not null default 'Chờ kích hoạt'
    check (status in ('Chờ kích hoạt', 'Hoạt động', 'Đã khóa', 'Đã xóa')),
  phone text,
  birth_date date,
  gender text,
  hometown text,
  reader_type text,
  student_code text,
  card_photo_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists profiles_phone_unique
  on public.profiles (phone)
  where phone is not null and phone <> '';

alter table public.profiles enable row level security;
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (full_name, phone, birth_date, gender, hometown, reader_type, student_code, card_photo_path)
  on public.profiles to authenticated;

create or replace function public.current_user_is_admin()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
set row_security = off
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and p.role = 'admin'
      and p.status = 'Hoạt động'
  );
$$;

revoke all on function public.current_user_is_admin() from public, anon;
grant execute on function public.current_user_is_admin() to authenticated;

drop policy if exists "profiles_read_own_or_admin" on public.profiles;
create policy "profiles_read_own_or_admin"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()) or public.current_user_is_admin());

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_domain text;
  v_name text;
begin
  v_domain := lower(split_part(coalesce(new.email, ''), '@', 2));
  if v_domain = '' or not exists (
    select 1 from public.allowed_signup_domains d where d.domain = v_domain
  ) then
    raise exception 'Email thuộc tên miền chưa được cho phép.';
  end if;

  v_name := nullif(trim(new.raw_user_meta_data ->> 'full_name'), '');
  insert into public.profiles (id, full_name, email, role, status, student_code)
  values (
    new.id,
    coalesce(v_name, split_part(new.email, '@', 1)),
    lower(new.email),
    'bandoc',
    case when new.email_confirmed_at is null then 'Chờ kích hoạt' else 'Hoạt động' end,
    nullif(trim(new.raw_user_meta_data ->> 'student_code'), '')
  )
  on conflict (id) do update
    set email = excluded.email,
        full_name = coalesce(nullif(public.profiles.full_name, ''), excluded.full_name);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

create or replace function public.handle_auth_user_confirmation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.profiles
  set email = lower(new.email),
      status = case
        when new.email_confirmed_at is not null and status = 'Chờ kích hoạt' then 'Hoạt động'
        else status
      end,
      updated_at = now()
  where id = new.id;
  return new;
end;
$$;

drop trigger if exists on_auth_user_confirmation_profile on auth.users;
create trigger on_auth_user_confirmation_profile
  after update of email, email_confirmed_at on auth.users
  for each row execute function public.handle_auth_user_confirmation();

create or replace function public.set_profile_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_profile_updated_at();

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

create table if not exists private.password_reset_otps (
  id uuid primary key default gen_random_uuid(),
  identifier_hash bytea not null,
  user_id uuid references auth.users (id) on delete set null,
  otp_hash bytea not null,
  ticket_hash bytea,
  requested_at timestamptz not null,
  expires_at timestamptz not null,
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null,
  verified_at timestamptz,
  used_at timestamptz
);

create index if not exists password_reset_otps_identifier_requested
  on private.password_reset_otps (identifier_hash, requested_at desc);
create index if not exists password_reset_otps_ticket
  on private.password_reset_otps (ticket_hash)
  where ticket_hash is not null;
revoke all on private.password_reset_otps from public, anon, authenticated;
grant select, insert, update, delete on private.password_reset_otps to service_role;

create or replace function public.issue_password_reset_otp(
  p_identifier_hash bytea,
  p_user_id uuid,
  p_otp_hash bytea,
  p_now timestamptz,
  p_expires_at timestamptz,
  p_resend_interval_seconds integer,
  p_max_per_hour integer,
  p_max_attempts integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, private
as $$
declare
  v_last timestamptz;
  v_count integer;
  v_wait integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(encode(p_identifier_hash, 'hex'), 0));

  select max(requested_at), count(*)
    into v_last, v_count
  from private.password_reset_otps
  where identifier_hash = p_identifier_hash
    and requested_at > p_now - interval '1 hour';

  if v_count >= p_max_per_hour then
    return jsonb_build_object('ok', false, 'reason', 'limit');
  end if;
  if v_last is not null and v_last > p_now - make_interval(secs => p_resend_interval_seconds) then
    v_wait := greatest(1, ceil(extract(epoch from (v_last + make_interval(secs => p_resend_interval_seconds) - p_now))::integer));
    return jsonb_build_object('ok', false, 'reason', 'wait', 'wait_seconds', v_wait);
  end if;

  update private.password_reset_otps
  set used_at = p_now
  where identifier_hash = p_identifier_hash and used_at is null;

  delete from private.password_reset_otps where requested_at < p_now - interval '1 day';
  insert into private.password_reset_otps (
    identifier_hash, user_id, otp_hash, requested_at, expires_at, max_attempts
  ) values (
    p_identifier_hash, p_user_id, p_otp_hash, p_now, p_expires_at, p_max_attempts
  );

  return jsonb_build_object('ok', true, 'wait_seconds', p_resend_interval_seconds);
end;
$$;

create or replace function public.verify_password_reset_otp(
  p_identifier_hash bytea,
  p_otp_hash bytea,
  p_ticket_hash bytea,
  p_now timestamptz
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, private
as $$
declare
  v_challenge private.password_reset_otps%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(encode(p_identifier_hash, 'hex'), 0));
  select * into v_challenge
  from private.password_reset_otps
  where identifier_hash = p_identifier_hash
    and used_at is null
    and verified_at is null
  order by requested_at desc
  limit 1
  for update;

  if not found or v_challenge.expires_at <= p_now then return 'expired'; end if;
  if v_challenge.attempts >= v_challenge.max_attempts then return 'locked'; end if;
  if v_challenge.user_id is null or v_challenge.otp_hash <> p_otp_hash then
    update private.password_reset_otps
    set attempts = attempts + 1
    where id = v_challenge.id;
    return 'invalid';
  end if;

  update private.password_reset_otps
  set verified_at = p_now, ticket_hash = p_ticket_hash
  where id = v_challenge.id;
  return 'verified';
end;
$$;

create or replace function public.consume_password_reset_ticket(
  p_ticket_hash bytea,
  p_now timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, private
as $$
declare
  v_challenge private.password_reset_otps%rowtype;
begin
  select * into v_challenge
  from private.password_reset_otps
  where ticket_hash = p_ticket_hash
    and verified_at is not null
    and used_at is null
    and expires_at > p_now
  limit 1
  for update;

  if not found or v_challenge.user_id is null then return null; end if;
  update private.password_reset_otps set used_at = p_now where id = v_challenge.id;
  return v_challenge.user_id;
end;
$$;

revoke all on function public.issue_password_reset_otp(bytea, uuid, bytea, timestamptz, timestamptz, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.verify_password_reset_otp(bytea, bytea, bytea, timestamptz) from public, anon, authenticated;
revoke all on function public.consume_password_reset_ticket(bytea, timestamptz) from public, anon, authenticated;
grant execute on function public.issue_password_reset_otp(bytea, uuid, bytea, timestamptz, timestamptz, integer, integer, integer) to service_role;
grant execute on function public.verify_password_reset_otp(bytea, bytea, bytea, timestamptz) to service_role;
grant execute on function public.consume_password_reset_ticket(bytea, timestamptz) to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('reader-card-photos', 'reader-card-photos', false, 5242880, array['image/jpeg'])
on conflict (id) do update
  set public = false,
      file_size_limit = 5242880,
      allowed_mime_types = array['image/jpeg'];

drop policy if exists "reader_card_photos_insert_own" on storage.objects;
create policy "reader_card_photos_insert_own"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'reader-card-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "reader_card_photos_read_own" on storage.objects;
create policy "reader_card_photos_read_own"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'reader-card-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "reader_card_photos_delete_own" on storage.objects;
create policy "reader_card_photos_delete_own"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'reader-card-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
