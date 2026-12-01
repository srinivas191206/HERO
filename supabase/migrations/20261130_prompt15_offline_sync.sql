-- ============================================================================
-- HERO Prompt 15: Offline-First & Cloud Synchronization Schema Parity Migration
-- Idempotent PostgreSQL DDL for Supabase State Cloud (NOT remotely deployed).
-- Covers events, dispatch_assignments, incident_verifications, incident_timeline,
-- incident_escalations, sync_checkpoints, and missing columns on incidents/evidence.
-- ============================================================================

-- 1. Extend public.incidents with unified lifecycle, confidence & GPS metadata columns
alter table public.incidents add column if not exists reference_number text;
alter table public.incidents add column if not exists police_station_id text;
alter table public.incidents add column if not exists police_station_name text;
alter table public.incidents add column if not exists lifecycle_state text default 'received';
alter table public.incidents add column if not exists urgency text default 'high';
alter table public.incidents add column if not exists confidence text default 'unknown';
alter table public.incidents add column if not exists delivery_status text default 'backend_received';
alter table public.incidents add column if not exists location_accuracy double precision;
alter table public.incidents add column if not exists location_timestamp bigint;
alter table public.incidents add column if not exists updated_at bigint;
alter table public.incidents add column if not exists resolved_at bigint;
alter table public.incidents add column if not exists closed_at bigint;
alter table public.incidents add column if not exists merged_into_incident_id text;

-- 2. Extend public.evidence with assignment linkage & idempotency dedup key
alter table public.evidence add column if not exists assignment_id text;
alter table public.evidence add column if not exists idempotency_key text;
create index if not exists idx_sb_evidence_assignment on public.evidence(assignment_id);
create index if not exists idx_sb_evidence_idempotency on public.evidence(idempotency_key);

-- 3. Unified Intake Events
create table if not exists public.events (
  id text primary key,
  idempotency_key text,
  source_type text not null,
  source_event_id text,
  sender_device_id text,
  sender_phone text,
  reporter_id text,
  incident_id text references public.incidents(id) on delete set null,
  district_id text not null references public.districts(id) on delete cascade,
  city_id text references public.cities(id) on delete set null,
  city_name text,
  police_station_id text,
  police_station_name text,
  event_type text not null,
  title text,
  description text,
  lat double precision,
  lng double precision,
  location_accuracy double precision,
  location_timestamp bigint,
  urgency_hint text,
  confidence_hint text,
  delivery_status text not null default 'backend_received',
  delivery_attempts integer not null default 1,
  correlation_status text not null default 'unlinked',
  correlation_reason text,
  payload_json text,
  occurred_at bigint not null,
  received_at bigint not null,
  acknowledged_at bigint,
  created_by text
);
create index if not exists idx_sb_events_district on public.events(district_id, received_at desc);
create index if not exists idx_sb_events_incident on public.events(incident_id, occurred_at desc);
create index if not exists idx_sb_events_idempotency on public.events(idempotency_key);

-- 4. Dispatch Assignments (Authoritative single mission model)
create table if not exists public.dispatch_assignments (
  id text primary key,
  incident_id text not null references public.incidents(id) on delete cascade,
  district_id text not null references public.districts(id) on delete cascade,
  city_id text references public.cities(id) on delete set null,
  city_name text,
  police_station_id text,
  police_station_name text,
  assignee_type text not null,
  assignee_id text not null,
  assignee_name text,
  assigned_by text not null,
  assigned_by_role text,
  status text not null default 'assigned',
  priority text not null default 'P1',
  notes text,
  assigned_at bigint not null,
  acknowledged_at bigint,
  en_route_at bigint,
  on_scene_at bigint,
  completed_at bigint,
  updated_at bigint not null,
  metadata text
);
create index if not exists idx_sb_assignments_incident on public.dispatch_assignments(incident_id, assigned_at desc);
create index if not exists idx_sb_assignments_assignee on public.dispatch_assignments(assignee_id, status);

-- 5. Incident Verifications
create table if not exists public.incident_verifications (
  id text primary key,
  incident_id text not null references public.incidents(id) on delete cascade,
  district_id text not null references public.districts(id) on delete cascade,
  city_id text references public.cities(id) on delete set null,
  police_station_id text,
  action text not null,
  previous_confidence text,
  new_confidence text,
  previous_lifecycle_state text,
  new_lifecycle_state text,
  notes text,
  verified_by text not null,
  verified_by_name text,
  verified_by_role text,
  created_at bigint not null
);

-- 6. Incident Escalations
create table if not exists public.incident_escalations (
  id text primary key,
  incident_id text not null references public.incidents(id) on delete cascade,
  district_id text not null references public.districts(id) on delete cascade,
  city_id text references public.cities(id) on delete set null,
  city_name text,
  police_station_id text,
  authority_level text not null default 'district',
  category text not null default 'other',
  reason text not null,
  supporting_notes text,
  status text not null default 'submitted',
  submitted_by text not null,
  submitted_by_name text,
  submitted_by_role text,
  submitted_at bigint not null,
  acknowledged_by text,
  acknowledged_by_name text,
  acknowledged_at bigint,
  district_response text,
  resolved_at bigint,
  closed_at bigint,
  updated_at bigint not null
);
create index if not exists idx_sb_escalations_district on public.incident_escalations(district_id, status, updated_at desc);

-- 7. Cloud Synchronization Checkpoints
create table if not exists public.sync_checkpoints (
  id text primary key,
  scope_key text unique not null,
  district_id text not null references public.districts(id) on delete cascade,
  entity_scope text not null default 'all',
  last_synced_at bigint not null,
  cursor_version integer not null default 0,
  updated_at bigint not null
);

-- Enable RLS matching hierarchical RBAC helpers already installed in schema.sql
alter table public.events enable row level security;
alter table public.dispatch_assignments enable row level security;
alter table public.incident_verifications enable row level security;
alter table public.incident_escalations enable row level security;
alter table public.sync_checkpoints enable row level security;

drop policy if exists "state_admin_all_events" on public.events;
create policy "state_admin_all_events" on public.events
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

drop policy if exists "state_admin_all_assignments" on public.dispatch_assignments;
create policy "state_admin_all_assignments" on public.dispatch_assignments
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

drop policy if exists "state_admin_all_verifications" on public.incident_verifications;
create policy "state_admin_all_verifications" on public.incident_verifications
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

drop policy if exists "state_admin_all_escalations" on public.incident_escalations;
create policy "state_admin_all_escalations" on public.incident_escalations
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

drop policy if exists "state_admin_all_sync_checkpoints" on public.sync_checkpoints;
create policy "state_admin_all_sync_checkpoints" on public.sync_checkpoints
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());
