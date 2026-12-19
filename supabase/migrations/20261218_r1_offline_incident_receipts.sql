-- ============================================================================
-- HERO R1: Offline-First Incident Reporting, Peer Relay Merge, & Message Receipts
-- Idempotent PostgreSQL DDL for Supabase State Cloud parity.
-- ============================================================================

alter table public.incidents add column if not exists incident_type text;
alter table public.incidents add column if not exists people_affected integer not null default 0;
alter table public.incidents add column if not exists photo_data text;
alter table public.incidents add column if not exists idempotency_key text;
create index if not exists idx_sb_incidents_idempotency on public.incidents(idempotency_key);

alter table public.messages add column if not exists delivery_status text not null default 'delivered';
alter table public.messages add column if not exists delivered_at bigint;
alter table public.messages add column if not exists read_at bigint;
alter table public.messages add column if not exists read_by text;

create table if not exists public.message_receipts (
  message_id text not null references public.messages(id) on delete cascade,
  user_id text not null,
  status text not null,
  delivered_at bigint,
  read_at bigint,
  primary key (message_id, user_id)
);

alter table public.message_receipts enable row level security;

drop policy if exists "state_admin_all_message_receipts" on public.message_receipts;
create policy "state_admin_all_message_receipts"
  on public.message_receipts
  for all
  to authenticated
  using (public.is_state_admin())
  with check (public.is_state_admin());
