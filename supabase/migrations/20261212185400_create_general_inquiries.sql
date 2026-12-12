-- Separate contact questions from projects: legacy project workers use the
-- service role and may treat any project ID as billable or schedulable.
-- Additive. No existing rows, grants, policies, or project workflows change.
-- Store only the question, reply contact, exact retry hash, and receipt time.
-- Browser roles cannot read or write; app routes authorize service-role reads.
-- Verify catalog grants/RLS and CRUD behavior on disposable PostgreSQL.
-- Roll back by disabling intake, not dropping saved questions.
create table public.general_inquiries (
  id uuid primary key,
  name text not null check (char_length(btrim(name)) between 1 and 100),
  email text not null check (char_length(btrim(email)) between 1 and 254),
  question text not null check (char_length(btrim(question)) between 1 and 1000),
  submission_fingerprint text not null check (submission_fingerprint ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
create index general_inquiries_received_idx on public.general_inquiries (created_at desc, id desc);
alter table public.general_inquiries enable row level security;
revoke all on table public.general_inquiries from public, anon, authenticated, service_role;
grant insert, select on table public.general_inquiries to service_role;
