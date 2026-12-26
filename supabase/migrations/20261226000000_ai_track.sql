-- learn-ibmi AI track badges: the six Part 1 unit badges and the
-- "AI for IBM i Developer" capstone, claimed with a LinkedIn sign-in.
--
-- Idempotent and additive. It runs on a fresh Supabase project and on the
-- existing ibmi-academy project, whose public.badges table predates this file
-- (recipient_email NOT NULL, 32-hex public_id, claim_nonce, and the
-- badge_verifications view). Existing academy rows stay valid and readable.
--
-- Access model: only the Netlify functions touch this table, with the
-- server-only secret key. The browser's publishable key (anon) and signed-in
-- learners (authenticated) get no table or view privileges, and RLS stays on
-- with no policies.

create table if not exists public.badges (
  id uuid primary key default gen_random_uuid(),
  public_id text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 16),
  recipient_email text,
  course_id text not null,
  score integer not null constraint badges_score_check check (score between 80 and 100),
  claim_nonce text,
  issued_at timestamptz not null default now()
);

-- Columns the AI track needs (no-ops when they exist).
alter table public.badges add column if not exists recipient_user_id uuid references auth.users (id) on delete cascade;
alter table public.badges add column if not exists recipient_name text;
alter table public.badges add column if not exists track_id text;
alter table public.badges add column if not exists correct_count integer;
alter table public.badges add column if not exists question_count integer;
-- Academy installs from before signed claims lack this one.
alter table public.badges add column if not exists claim_nonce text;

-- AI track rows identify the learner by user id, never by email.
alter table public.badges alter column recipient_email drop not null;
-- New ids: 16 hex characters (about 60 random bits). Existing 32-hex ids stay.
alter table public.badges alter column public_id set default substr(replace(gen_random_uuid()::text, '-', ''), 1, 16);

do $$
declare
  public_id_column smallint;
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.badges'::regclass and conname = 'badges_score_check') then
    alter table public.badges add constraint badges_score_check check (score between 80 and 100);
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.badges'::regclass and conname = 'badges_recipient_present') then
    alter table public.badges add constraint badges_recipient_present check (recipient_email is not null or recipient_user_id is not null);
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.badges'::regclass and conname = 'badges_user_rows_have_track') then
    alter table public.badges add constraint badges_user_rows_have_track check (recipient_user_id is null or track_id is not null);
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.badges'::regclass and conname = 'badges_recipient_name_length') then
    alter table public.badges add constraint badges_recipient_name_length check (recipient_name is null or char_length(recipient_name) between 1 and 120);
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.badges'::regclass and conname = 'badges_counts_valid') then
    alter table public.badges add constraint badges_counts_valid check (
      (correct_count is null and question_count is null)
      or (question_count between 1 and 100 and correct_count between 0 and question_count)
    );
  end if;

  -- public_id must be unique. Academy tables already have badges_public_id_key.
  select attnum into public_id_column from pg_attribute where attrelid = 'public.badges'::regclass and attname = 'public_id';
  if not exists (
    select 1 from pg_index
    where indrelid = 'public.badges'::regclass and indisunique and indnatts = 1 and indpred is null and indkey[0] = public_id_column
  ) then
    create unique index badges_public_id_unique on public.badges (public_id);
  end if;
end $$;

-- One badge per learner, track and unit; one badge per pass (claim nonce).
create unique index if not exists badges_user_track_course_unique
  on public.badges (recipient_user_id, track_id, course_id)
  where recipient_user_id is not null;
create unique index if not exists badges_claim_nonce_unique
  on public.badges (claim_nonce)
  where claim_nonce is not null;

-- RLS on with no anon/authenticated policies, and no privileges for those roles.
alter table public.badges enable row level security;
revoke all on public.badges from public;
revoke all on public.badges from anon, authenticated;
grant select, insert, delete on public.badges to service_role;

-- The academy's verification view ran with its owner's rights and bypassed
-- RLS. Make it run with the caller's rights and keep the browser roles out.
do $$
begin
  if exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'badge_verifications' and c.relkind = 'v'
  ) then
    alter view public.badge_verifications set (security_invoker = true);
    revoke all on public.badge_verifications from public;
    revoke all on public.badge_verifications from anon, authenticated;
  end if;
end $$;

comment on table public.badges is 'Issued learn-ibmi badges. Written and read only by the Netlify functions with the secret key.';
comment on column public.badges.recipient_name is 'Name from the learner''s LinkedIn identity at claim time, as plain text.';
comment on column public.badges.claim_nonce is 'Nonce of the quiz pass used to claim: one pass yields at most one badge.';

-- Verification (run in the SQL editor after applying; see DEPLOYMENT.md):
--
-- 1. Columns: recipient_email nullable; recipient_user_id, recipient_name,
--    track_id, correct_count and question_count present.
--    select column_name, data_type, is_nullable, column_default
--    from information_schema.columns
--    where table_schema = 'public' and table_name = 'badges'
--    order by ordinal_position;
--
-- 2. Indexes: badges_user_track_course_unique, badges_claim_nonce_unique and a
--    unique index on public_id.
--    select indexname, indexdef from pg_indexes where schemaname = 'public' and tablename = 'badges';
--
-- 3. RLS on and no policies (expect true, then no rows). This file creates no
--    policies and does not drop any; a policy listed here was added by hand.
--    The revokes above already keep anon and authenticated out, but drop it
--    anyway so the table's access stays easy to read.
--    select relrowsecurity from pg_class where oid = 'public.badges'::regclass;
--    select policyname, roles from pg_policies where schemaname = 'public' and tablename = 'badges';
--
-- 4. No privileges for the browser roles (expect no rows).
--    select table_name, grantee, privilege_type
--    from information_schema.role_table_grants
--    where table_schema = 'public'
--      and table_name in ('badges', 'badge_verifications')
--      and grantee in ('anon', 'authenticated', 'PUBLIC');
--
-- 5. The academy view, when present, runs with the caller's rights
--    (expect {security_invoker=true}, or no row on a fresh project).
--    select reloptions from pg_class where oid = to_regclass('public.badge_verifications');
