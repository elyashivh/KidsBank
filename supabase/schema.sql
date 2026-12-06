-- בנק הקטנים — Supabase schema
-- Run once in the Supabase dashboard: SQL Editor → New query → paste this whole file → Run.
-- Everything is private to the two parents (row level security); nothing is public except
-- this file's own code (the anon key is safe to publish — RLS is what actually protects the data).

create extension if not exists pgcrypto;

-- ---------- members (the parents) ----------
create type public.member_role as enum ('admin', 'member');

create table public.members (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 40),
  login_name text unique check (login_name is null or char_length(btrim(login_name)) between 1 and 30),
  role public.member_role not null default 'member',
  created_at timestamptz not null default now()
);

create or replace function public.my_role() returns public.member_role
language sql stable security definer set search_path = public as $$
  select role from public.members where user_id = auth.uid();
$$;

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where user_id = auth.uid());
$$;

-- Lets the sign-in screen show "set up the first account" vs "sign in", before anyone is signed in.
create or replace function public.has_any_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members);
$$;
grant execute on function public.has_any_member() to anon, authenticated;

-- Used only by the keepalive GitHub Action, so the free Supabase project never pauses from inactivity.
create or replace function public.ping() returns boolean
language sql stable as $$ select true; $$;
grant execute on function public.ping() to anon;

-- The family must always keep at least one admin.
create or replace function public.keep_an_admin() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.members) and not exists (select 1 from public.members where role = 'admin') then
    raise exception 'חייב להישאר הורה אחד לפחות עם הרשאת ניהול' using errcode = 'P0001';
  end if;
  return null;
end $$;
create trigger members_keep_admin after update or delete on public.members
  for each statement execute function public.keep_an_admin();

-- ---------- name-and-password logins ----------
-- Supabase needs an email per account, so a login name maps to a made-up internal address
-- u<32 hex>@family.invalid, computed deterministically by the app from the name (SHA-256).
-- ".invalid" can never receive mail — this is not a real email, just a key.

-- Internal: creates the auth account itself. Not callable directly from the app.
create or replace function public._create_login(p_email text, p_password text) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, email_change, email_change_token_new, recovery_token
  ) values (
    '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', p_email,
    extensions.crypt(p_password, extensions.gen_salt('bf', 10)), now(),
    '{"provider":"email","providers":["email"]}', '{}', now(), now(),
    '', '', '', ''
  );
  insert into auth.identities (user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (v_id, v_id::text, jsonb_build_object('sub', v_id::text, 'email', p_email, 'email_verified', true), 'email', now(), now(), now());
  return v_id;
end $$;

-- First parent ever: sets up their own name+password and becomes admin. Only works once (no members yet).
create or replace function public.bootstrap_admin(p_login_email text, p_login_name text, p_display_name text, p_password text) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_id uuid;
begin
  perform pg_advisory_xact_lock(42);
  if exists (select 1 from public.members) then
    raise exception 'כבר קיים חשבון הורה. אפשר רק להתחבר.' using errcode = 'P0001';
  end if;
  if p_login_email !~ '^u[0-9a-f]{32}@family\.invalid$' then raise exception 'שם הכניסה לא תקין' using errcode = 'P0001'; end if;
  if char_length(btrim(coalesce(p_login_name, ''))) not between 1 and 30 then raise exception 'שם הכניסה צריך להיות עד 30 תווים' using errcode = 'P0001'; end if;
  if char_length(btrim(coalesce(p_display_name, ''))) not between 1 and 40 then raise exception 'השם צריך להיות עד 40 תווים' using errcode = 'P0001'; end if;
  if char_length(coalesce(p_password, '')) not between 6 and 72 then raise exception 'הסיסמה צריכה להיות לפחות 6 תווים' using errcode = 'P0001'; end if;
  v_id := public._create_login(p_login_email, p_password);
  insert into public.members (user_id, display_name, login_name, role) values (v_id, btrim(p_display_name), btrim(p_login_name), 'admin');
  return v_id;
end $$;
grant execute on function public.bootstrap_admin(text, text, text, text) to anon;

-- Admin: add the second parent (or anyone else) with a name and password.
create or replace function public.create_family_user(
  p_login_email text, p_login_name text, p_display_name text, p_password text, p_role public.member_role
) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_id uuid;
begin
  if public.my_role() is distinct from 'admin' then raise exception 'רק הורה עם הרשאת ניהול יכול להוסיף חשבון' using errcode = 'P0001'; end if;
  if p_login_email !~ '^u[0-9a-f]{32}@family\.invalid$' then raise exception 'שם הכניסה לא תקין' using errcode = 'P0001'; end if;
  if char_length(btrim(coalesce(p_login_name, ''))) not between 1 and 30 then raise exception 'שם הכניסה צריך להיות עד 30 תווים' using errcode = 'P0001'; end if;
  if char_length(btrim(coalesce(p_display_name, ''))) not between 1 and 40 then raise exception 'השם צריך להיות עד 40 תווים' using errcode = 'P0001'; end if;
  if char_length(coalesce(p_password, '')) not between 6 and 72 then raise exception 'הסיסמה צריכה להיות לפחות 6 תווים' using errcode = 'P0001'; end if;
  if exists (select 1 from auth.users where email = p_login_email)
     or exists (select 1 from public.members where lower(login_name) = lower(btrim(p_login_name))) then
    raise exception 'כבר יש הורה עם שם הכניסה הזה' using errcode = 'P0001';
  end if;
  v_id := public._create_login(p_login_email, p_password);
  insert into public.members (user_id, display_name, login_name, role)
    values (v_id, btrim(p_display_name), btrim(p_login_name), coalesce(p_role, 'admin'));
  return v_id;
end $$;

-- Admin: give someone a new password.
create or replace function public.set_family_user_password(p_user uuid, p_password text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if public.my_role() is distinct from 'admin' then raise exception 'רק הורה עם הרשאת ניהול יכול לאפס סיסמאות' using errcode = 'P0001'; end if;
  if char_length(coalesce(p_password, '')) not between 6 and 72 then raise exception 'הסיסמה צריכה להיות לפחות 6 תווים' using errcode = 'P0001'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)), updated_at = now()
    where id = p_user;
end $$;

-- Admin: remove someone.
create or replace function public.remove_member(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.my_role() is distinct from 'admin' then raise exception 'רק הורה עם הרשאת ניהול יכול להסיר חשבון' using errcode = 'P0001'; end if;
  if p_user = auth.uid() then raise exception 'אי אפשר להסיר את עצמך' using errcode = 'P0001'; end if;
  delete from auth.users where id = p_user; -- membership row goes with it (on delete cascade)
end $$;

revoke execute on function public._create_login(text, text) from public, anon, authenticated;
revoke execute on function public.create_family_user(text, text, text, text, public.member_role),
  public.set_family_user_password(uuid, text), public.remove_member(uuid) from public, anon;
grant execute on function public.create_family_user(text, text, text, text, public.member_role),
  public.set_family_user_password(uuid, text), public.remove_member(uuid) to authenticated;

-- ---------- kids ----------
create table public.kids (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 24),
  color text not null,
  animal text not null,
  checking numeric not null default 0,
  created_at timestamptz not null default now()
);

create table public.kid_transactions (
  id uuid primary key default gen_random_uuid(),
  kid_id uuid not null references public.kids (id) on delete cascade,
  type text not null check (type in ('deposit', 'withdraw', 'open_savings', 'close_savings', 'early_close')),
  amount numeric not null,
  delta numeric not null,
  note text,
  balance_after numeric not null,
  created_at timestamptz not null default now()
);
create index kid_transactions_kid_id_idx on public.kid_transactions (kid_id, created_at desc);

create table public.kid_savings_plans (
  id uuid primary key default gen_random_uuid(),
  kid_id uuid not null references public.kids (id) on delete cascade,
  plan_type text not null check (plan_type in ('annual', 'monthly')),
  principal numeric not null,
  rate_annual numeric not null,
  term_days int not null,
  start_ts timestamptz not null default now(),
  status text not null default 'active' check (status in ('active', 'closed', 'broken')),
  closed_ts timestamptz,
  payout numeric
);
create index kid_savings_plans_kid_id_idx on public.kid_savings_plans (kid_id);

-- Links a transaction to the plan it belongs to. ON DELETE CASCADE lets "delete a plan opened
-- by mistake" erase the plan AND its opening transaction in one statement, leaving no trace —
-- unlike a real close/early-withdrawal, which only updates status and keeps full history.
alter table public.kid_transactions add column plan_id uuid references public.kid_savings_plans (id) on delete cascade;

-- Atomic balance change: a single UPDATE ... RETURNING is one indivisible step in Postgres,
-- so two parents changing the same kid's balance at the same instant are safely serialized —
-- the second one builds on the first one's already-committed result instead of overwriting it.
create or replace function public.adjust_checking(p_kid uuid, p_delta numeric, p_allow_negative boolean default false) returns numeric
language plpgsql security invoker set search_path = public as $$
declare
  v_new numeric;
begin
  if not public.is_member() then raise exception 'אין הרשאה' using errcode = 'P0001'; end if;
  update public.kids set checking = checking + p_delta where id = p_kid returning checking into v_new;
  if v_new is null then raise exception 'הילד/ה לא נמצא/ה' using errcode = 'P0001'; end if;
  if not p_allow_negative and v_new < 0 then
    raise exception 'אין מספיק כסף בעובר ושב' using errcode = 'P0001';
  end if;
  return v_new;
end $$;
grant execute on function public.adjust_checking(uuid, numeric, boolean) to authenticated;

-- ---------- access rules ----------
-- RLS policies alone are not enough — Postgres also requires these base grants,
-- otherwise every request fails with "permission denied for table X" before RLS even runs.
grant select, update on public.members to authenticated;
grant select, insert, update, delete on public.kids, public.kid_transactions, public.kid_savings_plans to authenticated;

alter table public.members enable row level security;
alter table public.kids enable row level security;
alter table public.kid_transactions enable row level security;
alter table public.kid_savings_plans enable row level security;

create policy members_select on public.members for select to authenticated using (true);
create policy members_admin_write on public.members for update to authenticated
  using (public.my_role() = 'admin') with check (public.my_role() = 'admin');

create policy kids_rw on public.kids for all to authenticated
  using (public.is_member()) with check (public.is_member());
create policy kidtx_rw on public.kid_transactions for all to authenticated
  using (public.is_member()) with check (public.is_member());
create policy kidsav_rw on public.kid_savings_plans for all to authenticated
  using (public.is_member()) with check (public.is_member());
