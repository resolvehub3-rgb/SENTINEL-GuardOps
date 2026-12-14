-- Sentinel GuardOps — Vercel deployment migration
-- Run this once in the Supabase SQL editor:
--   Dashboard -> SQL Editor -> New query -> paste -> Run

-- ---------------------------------------------------------------------------
-- 1. Optimistic-concurrency version column on the shared state document.
--    The serverless API uses compare-and-swap writes (update ... where
--    version = ?) so concurrent function instances cannot clobber each other.
-- ---------------------------------------------------------------------------
alter table public.guardops_state
  add column if not exists version bigint not null default 0;

-- ---------------------------------------------------------------------------
-- 2. Server-side session store (replaces the old in-memory session Map).
--    Written/read only by the API with the service-role key.
-- ---------------------------------------------------------------------------
create table if not exists public.guardops_sessions (
  token text primary key,
  user_id text not null,
  role text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index if not exists guardops_sessions_user_id_idx
  on public.guardops_sessions (user_id);

create index if not exists guardops_sessions_expires_at_idx
  on public.guardops_sessions (expires_at);

-- RLS enabled with no policies: the browser (anon key) cannot read or write
-- sessions; the server uses the service-role key, which bypasses RLS.
alter table public.guardops_sessions enable row level security;
