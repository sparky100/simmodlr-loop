-- Minimal stand-ins for the Supabase-managed parts a vanilla Postgres
-- instance does not have, so migrations 001-021 can be applied from zero in
-- CI and in local database tests.
--
-- This is deliberately small: only the roles, auth functions, and the tables
-- referenced by migrations (profiles / sibling app tables in 010, storage in
-- 019). The real policies and triggers are the migrations themselves - if a
-- migration depends on a real Supabase facility beyond this, applying it here
-- will fail loudly.

do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin; exception when duplicate_object then null; end $$;

grant usage on schema public to anon, authenticated;
grant usage on schema public to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated;
alter default privileges in schema public grant all on sequences to anon, authenticated;
-- Supabase grants EXECUTE on new public functions to anon/authenticated by
-- default; migrations that need to restrict it revoke it explicitly (004/005
-- do for sd_is_collaborator, which is exactly the kind of rule the migration
-- tests should exercise).
alter default privileges in schema public grant execute on functions to anon, authenticated;

create schema if not exists auth;
grant usage on schema auth to anon, authenticated;

create table if not exists auth.users (
  id uuid primary key,
  email text
);

create or replace function auth.uid()
returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid
$$;

create or replace function auth.jwt()
returns jsonb language sql stable as $$
  select coalesce(current_setting('request.jwt.claims', true)::jsonb, '{}'::jsonb)
$$;

grant execute on function auth.uid() to anon, authenticated;
grant execute on function auth.jwt() to anon, authenticated;

-- Sibling-app tables and profile read by migration 010's admin function.
create table if not exists public.profiles (
  id             uuid primary key references auth.users(id) on delete cascade,
  email          text,
  role           text not null default 'user',
  plan           text not null default 'free',
  suspended      boolean not null default false,
  signup_at      timestamptz default now(),
  last_active_at timestamptz,
  display_name   text,
  full_name      text,
  initials       text,
  color          text
);

create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin'
  )
$$;

create table if not exists public.des_models (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users(id) on delete cascade,
  updated_at timestamptz default now()
);

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  updated_at timestamptz default now()
);

-- Supabase Storage stand-ins for migration 019 (precomputed published results).
create schema if not exists storage;
grant usage on schema storage to anon, authenticated;

create table if not exists storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null default false,
  created_at timestamptz default now()
);

create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets(id),
  name text not null,
  owner uuid,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique (bucket_id, name)
);

alter table storage.objects enable row level security;

create or replace function storage.foldername(name text)
returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:coalesce(array_length(string_to_array(name, '/'), 1) - 1, 0)]
$$;

grant select, insert, update, delete on storage.buckets to anon, authenticated;
grant select, insert, update, delete on storage.objects to anon, authenticated;
grant execute on function storage.foldername(text) to anon, authenticated;
