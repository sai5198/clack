-- Clack cloud sync schema for Supabase (free plan).
-- Run this once in the Supabase dashboard: SQL Editor -> New query -> paste -> Run.
-- It creates the drafts table and turns on row level security (RLS), so each
-- user can read and write only their own drafts.

create table if not exists public.drafts (
  user_id uuid not null references auth.users (id) on delete cascade,
  id text not null,
  payload jsonb not null,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  primary key (user_id, id)
);

alter table public.drafts enable row level security;

drop policy if exists "clack_own_drafts" on public.drafts;
create policy "clack_own_drafts" on public.drafts
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Only signed-in users may touch this table.
revoke all on public.drafts from anon;
grant select, insert, update, delete on public.drafts to authenticated;
