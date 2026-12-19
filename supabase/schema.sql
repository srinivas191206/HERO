-- ============================================================================
-- HERO (Hybrid Emergency Response & Operations) — Supabase State Cloud Schema
-- Tier 1 State Aggregation Database (PostgreSQL + Realtime + RLS)
-- ============================================================================

create extension if not exists "pgcrypto";

-- 1. Districts Registry
create table if not exists public.districts (
  id text primary key,
  code text unique not null,
  name text not null,
  state_name text not null default 'Andhra Pradesh',
  center_lat double precision not null default 17.6868,
  center_lng double precision not null default 83.2185,
  node_key_hash text,
  status text not null default 'provisioning' check (status in ('online', 'offline', 'provisioning')),
  last_sync_at bigint,
  created_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);

-- 1B. Cities / Operational Jurisdictions (Scoped to District; 'city' or 'campus')
create table if not exists public.cities (
  id text primary key,
  code text unique not null,
  name text not null,
  district_id text not null references public.districts(id) on delete cascade,
  jurisdiction_type text not null default 'city' check (jurisdiction_type in ('city', 'campus')),
  center_lat double precision,
  center_lng double precision,
  min_lat double precision,
  max_lat double precision,
  min_lng double precision,
  max_lng double precision,
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  unique(district_id, name)
);

-- 2. Teams (Scoped to District, optional City/Jurisdiction)
create table if not exists public.teams (
  id text primary key,
  district_id text not null references public.districts(id) on delete cascade,
  city_id text references public.cities(id) on delete set null,
  name text not null,
  description text,
  color text not null default '#0284C7'
);

-- 3. Users (Officers, Station Commanders, City Commanders/Dispatchers, District Dispatchers, State Admins)
create table if not exists public.users (
  id text primary key,
  badge_number text unique not null,
  pin_hash text not null,
  name text not null,
  role text not null check (role in ('officer', 'dispatcher', 'city_commander', 'city_dispatcher', 'station_commander', 'state_admin')),
  status text not null default 'Offline',
  battery integer default 100,
  team_id text references public.teams(id) on delete set null,
  district_id text not null references public.districts(id) on delete cascade,
  city_id text references public.cities(id) on delete set null,
  police_station_id text,
  last_heartbeat bigint,
  last_lat double precision,
  last_lng double precision,
  auth_user_id uuid unique
);

-- 3B. Police Stations (APSAC + District-Created + Reference Jurisdictions)
create table if not exists public.police_stations (
  id text primary key,
  code text not null,
  name text not null,
  district_id text not null references public.districts(id) on delete cascade,
  city_id text references public.cities(id) on delete set null,
  division_name text,
  subdivision_name text,
  circle_name text,
  mandal_name text,
  village_name text,
  phone_no text,
  lat double precision not null,
  lng double precision not null,
  bbox_xmin double precision,
  bbox_ymin double precision,
  bbox_xmax double precision,
  bbox_ymax double precision,
  source text not null default 'apsac',
  status text not null default 'active' check (status in ('active', 'offline', 'standby')),
  created_by text,
  created_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);

-- 3C. District, City & Station Emergency Facilities (Police, CRPF, Rescue, Medical)
create table if not exists public.facilities (
  id text primary key,
  district_id text not null references public.districts(id) on delete cascade,
  city_id text references public.cities(id) on delete set null,
  police_station_id text,
  category text not null check (category in ('police', 'crpf', 'rescue', 'medical')),
  sub_type text not null,
  name text not null,
  status text not null default 'available' check (status in ('available', 'partial', 'busy', 'offline')),
  total_capacity integer not null default 0,
  available_count integer not null default 0,
  personnel_count integer not null default 0,
  contact_no text,
  address text,
  lat double precision,
  lng double precision,
  source text not null default 'operator',
  notes text,
  updated_by text,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);

-- 4. Incidents (P1-P4)
-- Also ingests citizen SafeWalk SOS alerts (id = alertId, reporter_id = caller phone,
-- timeline JSONB entries track 30s GPS breadcrumbs + call verification & escalation metadata).
create table if not exists public.incidents (
  id text primary key,
  district_id text not null references public.districts(id) on delete cascade,
  city_id text references public.cities(id) on delete set null,
  city_name text,
  police_station_id text,
  police_station_name text,
  title text not null,
  description text,
  priority text not null check (priority in ('P1', 'P2', 'P3', 'P4')),
  status text not null default 'Open' check (status in ('Open', 'Dispatched', 'Resolved', 'Closed')),
  location_lat double precision,
  location_lng double precision,
  reporter_id text not null,
  assignee_id text,
  timestamp bigint not null,
  timeline jsonb not null default '[]'::jsonb,
  ping_count integer not null default 1,
  call_attempts integer not null default 0,
  verification_status text not null default 'pending_call',
  escalated_at bigint,
  assigned_team_id text
);

-- 5. Tactical Messages
create table if not exists public.messages (
  id text primary key,
  district_id text not null references public.districts(id) on delete cascade,
  city_id text references public.cities(id) on delete set null,
  police_station_id text,
  sender_id text not null,
  recipient_id text,
  team_id text,
  body text not null,
  priority integer not null default 5,
  timestamp bigint not null,
  is_broadcast boolean not null default false
);

-- 6. Evidence Vault (SHA-256 Verified)
create table if not exists public.evidence (
  id text primary key,
  district_id text not null references public.districts(id) on delete cascade,
  officer_id text not null,
  incident_id text,
  description text,
  file_path text,
  storage_object_path text,
  hash text not null,
  hash_verified boolean not null default false,
  location_lat double precision,
  location_lng double precision,
  timestamp bigint not null
);

-- 7. Security Audit Trail
create table if not exists public.audit_logs (
  id text primary key,
  district_id text references public.districts(id) on delete cascade,
  user_id text,
  action text not null,
  ip_address text,
  timestamp bigint not null
);

-- Indexes for State Dashboard queries
create index if not exists idx_sb_cities_district on public.cities(district_id, status);
create index if not exists idx_sb_cities_type on public.cities(jurisdiction_type, status);
create index if not exists idx_sb_incidents_district on public.incidents(district_id, priority, timestamp desc);
create index if not exists idx_sb_incidents_priority_status on public.incidents(priority, status, timestamp desc);
create index if not exists idx_sb_users_district on public.users(district_id, role);
create index if not exists idx_sb_evidence_district on public.evidence(district_id, timestamp desc);
create index if not exists idx_sb_audit_district on public.audit_logs(district_id, timestamp desc);

-- ============================================================================
-- Row Level Security (RLS)
-- ============================================================================
alter table public.districts enable row level security;
alter table public.cities enable row level security;
alter table public.teams enable row level security;
alter table public.users enable row level security;
alter table public.incidents enable row level security;
alter table public.messages enable row level security;
alter table public.evidence enable row level security;
alter table public.audit_logs enable row level security;

-- Helper functions: read trusted identity & organisational assignments directly from public.users
-- Never trust client-editable auth user_metadata or request headers for RBAC/scope checks.
create or replace function public.is_state_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.users
    where auth_user_id = auth.uid()
      and role = 'state_admin'
  );
$$;

create or replace function public.current_hero_user_id()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select id from public.users where auth_user_id = auth.uid() limit 1;
$$;

create or replace function public.current_hero_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.users where auth_user_id = auth.uid() limit 1;
$$;

create or replace function public.current_hero_district_id()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select district_id from public.users where auth_user_id = auth.uid() limit 1;
$$;

create or replace function public.current_hero_city_id()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(u.city_id, ps.city_id)
  from public.users u
  left join public.police_stations ps on u.police_station_id = ps.id
  where u.auth_user_id = auth.uid()
  limit 1;
$$;

create or replace function public.current_hero_station_id()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select police_station_id from public.users where auth_user_id = auth.uid() limit 1;
$$;

-- Idempotently upgrade users.role constraint to allow city_commander & city_dispatcher on existing deployments
alter table public.users drop constraint if exists users_role_check;
alter table public.users
  add constraint users_role_check
  check (role in ('officer', 'dispatcher', 'city_commander', 'city_dispatcher', 'station_commander', 'state_admin'));

-- State Admins can read/manage all districts, cities, teams, users, incidents, messages, evidence, audit_logs
drop policy if exists "state_admin_all_districts" on public.districts;
create policy "state_admin_all_districts" on public.districts
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

drop policy if exists "state_admin_all_cities" on public.cities;
create policy "state_admin_all_cities" on public.cities
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

drop policy if exists "state_admin_all_teams" on public.teams;
create policy "state_admin_all_teams" on public.teams
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

drop policy if exists "state_admin_all_users" on public.users;
create policy "state_admin_all_users" on public.users
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

drop policy if exists "state_admin_all_incidents" on public.incidents;
create policy "state_admin_all_incidents" on public.incidents
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

drop policy if exists "state_admin_all_messages" on public.messages;
create policy "state_admin_all_messages" on public.messages
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

drop policy if exists "state_admin_all_evidence" on public.evidence;
create policy "state_admin_all_evidence" on public.evidence
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

drop policy if exists "state_admin_all_audit" on public.audit_logs;
create policy "state_admin_all_audit" on public.audit_logs
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

-- Scoped hierarchical RLS policies for District Dispatchers, City roles, Station Commanders & Officers
drop policy if exists "scoped_read_districts" on public.districts;
create policy "scoped_read_districts" on public.districts
  for select to authenticated
  using (id = public.current_hero_district_id());

drop policy if exists "scoped_cities_access" on public.cities;
create policy "scoped_cities_access" on public.cities
  for select to authenticated
  using (
    (public.current_hero_role() = 'dispatcher' and district_id = public.current_hero_district_id())
    or (public.current_hero_role() in ('city_commander', 'city_dispatcher', 'station_commander') and id = public.current_hero_city_id())
  );

drop policy if exists "scoped_stations_access" on public.police_stations;
create policy "scoped_stations_access" on public.police_stations
  for select to authenticated
  using (
    (public.current_hero_role() = 'dispatcher' and district_id = public.current_hero_district_id())
    or (public.current_hero_role() in ('city_commander', 'city_dispatcher') and city_id = public.current_hero_city_id())
    or (public.current_hero_role() in ('station_commander', 'officer') and id = public.current_hero_station_id())
  );

drop policy if exists "scoped_facilities_access" on public.facilities;
create policy "scoped_facilities_access" on public.facilities
  for select to authenticated
  using (
    (public.current_hero_role() = 'dispatcher' and district_id = public.current_hero_district_id())
    or (public.current_hero_role() in ('city_commander', 'city_dispatcher') and city_id = public.current_hero_city_id())
    or (public.current_hero_role() = 'station_commander' and police_station_id = public.current_hero_station_id())
  );

drop policy if exists "scoped_teams_access" on public.teams;
create policy "scoped_teams_access" on public.teams
  for select to authenticated
  using (
    (public.current_hero_role() = 'dispatcher' and district_id = public.current_hero_district_id())
    or (public.current_hero_role() in ('city_commander', 'city_dispatcher') and district_id = public.current_hero_district_id() and (city_id = public.current_hero_city_id() or city_id is null))
    or (public.current_hero_role() in ('station_commander', 'officer') and district_id = public.current_hero_district_id())
  );

drop policy if exists "scoped_users_access" on public.users;
create policy "scoped_users_access" on public.users
  for select to authenticated
  using (
    id = public.current_hero_user_id()
    or (public.current_hero_role() = 'dispatcher' and district_id = public.current_hero_district_id())
    or (public.current_hero_role() in ('city_commander', 'city_dispatcher') and city_id = public.current_hero_city_id())
    or (public.current_hero_role() = 'station_commander' and police_station_id = public.current_hero_station_id())
  );

drop policy if exists "scoped_incidents_access" on public.incidents;
create policy "scoped_incidents_access" on public.incidents
  for select to authenticated
  using (
    (public.current_hero_role() = 'dispatcher' and district_id = public.current_hero_district_id())
    or (public.current_hero_role() in ('city_commander', 'city_dispatcher') and district_id = public.current_hero_district_id() and city_id = public.current_hero_city_id())
    or (public.current_hero_role() = 'station_commander' and police_station_id = public.current_hero_station_id())
    or (public.current_hero_role() = 'officer' and (assignee_id = public.current_hero_user_id() or reporter_id = public.current_hero_user_id()))
  );

drop policy if exists "scoped_messages_access" on public.messages;
create policy "scoped_messages_access" on public.messages
  for select to authenticated
  using (
    sender_id = public.current_hero_user_id()
    or recipient_id = public.current_hero_user_id()
    or (public.current_hero_role() = 'dispatcher' and district_id = public.current_hero_district_id())
    or (public.current_hero_role() in ('city_commander', 'city_dispatcher') and city_id = public.current_hero_city_id())
    or (public.current_hero_role() = 'station_commander' and police_station_id = public.current_hero_station_id())
  );

drop policy if exists "scoped_evidence_access" on public.evidence;
create policy "scoped_evidence_access" on public.evidence
  for select to authenticated
  using (
    officer_id = public.current_hero_user_id()
    or (public.current_hero_role() = 'dispatcher' and district_id = public.current_hero_district_id())
    or (public.current_hero_role() in ('city_commander', 'city_dispatcher') and exists (select 1 from public.users u where u.id = evidence.officer_id and u.city_id = public.current_hero_city_id()))
    or (public.current_hero_role() = 'station_commander' and exists (select 1 from public.users u where u.id = evidence.officer_id and u.police_station_id = public.current_hero_station_id()))
  );

drop policy if exists "scoped_audit_access" on public.audit_logs;
create policy "scoped_audit_access" on public.audit_logs
  for select to authenticated
  using (
    (public.current_hero_role() = 'dispatcher' and district_id = public.current_hero_district_id())
    or (public.current_hero_role() = 'city_commander' and exists (select 1 from public.users u where u.id = audit_logs.user_id and u.city_id = public.current_hero_city_id()))
  );

-- Realtime publication for live State Command Center updates (idempotent)
do $$
declare
  tbl text;
begin
  foreach tbl in array array['districts', 'incidents', 'users', 'dispatch_assignments'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end $$;

-- Evidence Storage Bucket (Private)
insert into storage.buckets (id, name, public)
values ('hero-evidence', 'hero-evidence', false)
on conflict (id) do nothing;

-- Receiver SMS Gateway Direct Cloud Ingest RPC (safe over mobile internet using anon key + gateway key)
alter table public.incidents add column if not exists ping_count integer not null default 1;
alter table public.incidents add column if not exists call_attempts integer not null default 0;
alter table public.incidents add column if not exists verification_status text not null default 'pending_call';
alter table public.incidents add column if not exists police_station_id text;
alter table public.incidents add column if not exists police_station_name text;
alter table public.users add column if not exists police_station_id text;
alter table public.messages add column if not exists police_station_id text;

-- City / Operational Jurisdiction idempotent linkage across existing entities
alter table public.teams add column if not exists city_id text references public.cities(id) on delete set null;
alter table public.users add column if not exists city_id text references public.cities(id) on delete set null;
alter table public.police_stations add column if not exists city_id text references public.cities(id) on delete set null;
alter table public.facilities add column if not exists city_id text references public.cities(id) on delete set null;
alter table public.incidents add column if not exists city_id text references public.cities(id) on delete set null;
alter table public.incidents add column if not exists city_name text;
alter table public.messages add column if not exists city_id text references public.cities(id) on delete set null;

create index if not exists idx_sb_stations_city on public.police_stations(city_id, status);
create index if not exists idx_sb_facilities_city on public.facilities(city_id, category);
create index if not exists idx_sb_users_city on public.users(city_id, role);
create index if not exists idx_sb_teams_city on public.teams(city_id);
create index if not exists idx_sb_incidents_city on public.incidents(city_id, status, priority);
create index if not exists idx_sb_messages_city on public.messages(city_id, timestamp desc);

alter table public.police_stations enable row level security;
alter table public.facilities enable row level security;

drop policy if exists "state_admin_all_police_stations" on public.police_stations;
create policy "state_admin_all_police_stations" on public.police_stations
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

drop policy if exists "state_admin_all_facilities" on public.facilities;
create policy "state_admin_all_facilities" on public.facilities
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());
alter table public.incidents add column if not exists escalated_at bigint;
alter table public.incidents add column if not exists assigned_team_id text;
alter table public.evidence add column if not exists assignment_id text;
alter table public.evidence add column if not exists idempotency_key text;

-- ============================================================================
-- Unified Event, Incident Lifecycle, Verification, Dispatch & Timeline Tables
-- ============================================================================
alter table public.incidents add column if not exists reference_number text;
alter table public.incidents add column if not exists category text;
alter table public.incidents add column if not exists source_classification text default 'system';
alter table public.incidents add column if not exists lifecycle_state text not null default 'received';
alter table public.incidents add column if not exists urgency text not null default 'medium';
alter table public.incidents add column if not exists confidence text not null default 'unknown';
alter table public.incidents add column if not exists delivery_status text not null default 'backend_received';
alter table public.incidents add column if not exists operator_acknowledged_at bigint;
alter table public.incidents add column if not exists operator_acknowledged_by text;
alter table public.incidents add column if not exists location_accuracy double precision;
alter table public.incidents add column if not exists location_timestamp bigint;
alter table public.incidents add column if not exists updated_at bigint;
alter table public.incidents add column if not exists resolved_at bigint;
alter table public.incidents add column if not exists closed_at bigint;
alter table public.incidents add column if not exists merged_into_incident_id text;
alter table public.incidents add column if not exists metadata text;

create table if not exists public.events (
  id text primary key,
  idempotency_key text unique,
  source_type text not null default 'system',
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

create table if not exists public.dispatch_assignments (
  id text primary key,
  incident_id text not null references public.incidents(id) on delete cascade,
  district_id text not null references public.districts(id) on delete cascade,
  city_id text references public.cities(id) on delete set null,
  city_name text,
  police_station_id text,
  police_station_name text,
  assignee_type text not null check (assignee_type in ('officer', 'team', 'station', 'unit')),
  assignee_id text not null,
  assignee_name text,
  assigned_by text not null,
  assigned_by_role text,
  status text not null default 'assigned' check (status in (
    'pending', 'assigned', 'acknowledged', 'en_route', 'on_scene',
    'assistance_provided', 'unable_to_locate', 'completed', 'unavailable', 'cancelled'
  )),
  priority text not null default 'P1' check (priority in ('P1', 'P2', 'P3', 'P4')),
  notes text,
  assigned_at bigint not null,
  acknowledged_at bigint,
  en_route_at bigint,
  on_scene_at bigint,
  completed_at bigint,
  updated_at bigint not null,
  metadata text
);

create table if not exists public.incident_verifications (
  id text primary key,
  incident_id text not null references public.incidents(id) on delete cascade,
  district_id text not null references public.districts(id) on delete cascade,
  city_id text references public.cities(id) on delete set null,
  police_station_id text,
  action text not null check (action in (
    'mark_verified', 'mark_confirmed', 'mark_unable_to_verify',
    'mark_accidental_cancelled', 'manual_correction', 'call_attempt', 'mark_safe'
  )),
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

create table if not exists public.incident_timeline (
  id text primary key,
  incident_id text not null references public.incidents(id) on delete cascade,
  event_id text references public.events(id) on delete set null,
  assignment_id text references public.dispatch_assignments(id) on delete set null,
  district_id text not null references public.districts(id) on delete cascade,
  city_id text references public.cities(id) on delete set null,
  police_station_id text,
  actor_id text,
  actor_name text,
  actor_role text,
  event_type text not null,
  summary text not null,
  details_json text,
  occurred_at bigint not null
);

create index if not exists idx_sb_incidents_lifecycle on public.incidents(lifecycle_state, urgency, confidence);
create index if not exists idx_sb_events_incident on public.events(incident_id, occurred_at desc);
create index if not exists idx_sb_events_scope on public.events(district_id, city_id, police_station_id, received_at desc);
create index if not exists idx_sb_assignments_incident on public.dispatch_assignments(incident_id, assigned_at desc);
create index if not exists idx_sb_assignments_assignee on public.dispatch_assignments(assignee_id, status);
create index if not exists idx_sb_verifications_incident on public.incident_verifications(incident_id, created_at desc);
create index if not exists idx_sb_timeline_incident on public.incident_timeline(incident_id, occurred_at asc);

alter table public.events enable row level security;
alter table public.dispatch_assignments enable row level security;
alter table public.incident_verifications enable row level security;
alter table public.incident_timeline enable row level security;

drop policy if exists "state_admin_all_events" on public.events;
create policy "state_admin_all_events" on public.events
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

drop policy if exists "scoped_events_access" on public.events;
create policy "scoped_events_access" on public.events
  for select to authenticated
  using (
    (public.current_hero_role() = 'dispatcher' and district_id = public.current_hero_district_id())
    or (public.current_hero_role() in ('city_commander', 'city_dispatcher') and district_id = public.current_hero_district_id() and city_id = public.current_hero_city_id())
    or (public.current_hero_role() = 'station_commander' and police_station_id = public.current_hero_station_id())
    or (public.current_hero_role() = 'officer' and reporter_id = public.current_hero_user_id())
  );

drop policy if exists "state_admin_all_assignments" on public.dispatch_assignments;
create policy "state_admin_all_assignments" on public.dispatch_assignments
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

drop policy if exists "scoped_assignments_access" on public.dispatch_assignments;
create policy "scoped_assignments_access" on public.dispatch_assignments
  for select to authenticated
  using (
    (public.current_hero_role() = 'dispatcher' and district_id = public.current_hero_district_id())
    or (public.current_hero_role() in ('city_commander', 'city_dispatcher') and district_id = public.current_hero_district_id() and city_id = public.current_hero_city_id())
    or (public.current_hero_role() = 'station_commander' and police_station_id = public.current_hero_station_id())
    or (public.current_hero_role() = 'officer' and assignee_id = public.current_hero_user_id())
  );

drop policy if exists "state_admin_all_verifications" on public.incident_verifications;
create policy "state_admin_all_verifications" on public.incident_verifications
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

drop policy if exists "scoped_verifications_access" on public.incident_verifications;
create policy "scoped_verifications_access" on public.incident_verifications
  for select to authenticated
  using (
    (public.current_hero_role() = 'dispatcher' and district_id = public.current_hero_district_id())
    or (public.current_hero_role() in ('city_commander', 'city_dispatcher') and district_id = public.current_hero_district_id() and city_id = public.current_hero_city_id())
    or (public.current_hero_role() = 'station_commander' and police_station_id = public.current_hero_station_id())
  );

drop policy if exists "state_admin_all_timeline" on public.incident_timeline;
create policy "state_admin_all_timeline" on public.incident_timeline
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

drop policy if exists "scoped_timeline_access" on public.incident_timeline;
create policy "scoped_timeline_access" on public.incident_timeline
  for select to authenticated
  using (
    (public.current_hero_role() = 'dispatcher' and district_id = public.current_hero_district_id())
    or (public.current_hero_role() in ('city_commander', 'city_dispatcher') and district_id = public.current_hero_district_id() and city_id = public.current_hero_city_id())
    or (public.current_hero_role() = 'station_commander' and police_station_id = public.current_hero_station_id())
    or (public.current_hero_role() = 'officer' and exists (
      select 1 from public.dispatch_assignments da
      where da.incident_id = incident_timeline.incident_id
        and da.assignee_id = public.current_hero_user_id()
    ))
  );

create or replace function public.ingest_safewalk_sos(
  p_gateway_key text,
  p_alert_id text,
  p_lat double precision default null,
  p_lng double precision default null,
  p_trigger text default 'manual',
  p_user_phone text default 'anonymous',
  p_timestamp bigint default null,
  p_status text default 'ping',
  p_verification_action text default null,
  p_district_id text default null,
  p_raw_message text default null,
  p_maps_url text default null,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lat double precision := case
    when p_lat is not null and p_lng is not null
      and abs(p_lat) <= 90 and abs(p_lng) <= 180
      and not (abs(p_lat) < 0.0001 and abs(p_lng) < 0.0001)
    then p_lat else null end;
  v_lng double precision := case
    when p_lat is not null and p_lng is not null
      and abs(p_lat) <= 90 and abs(p_lng) <= 180
      and not (abs(p_lat) < 0.0001 and abs(p_lng) < 0.0001)
    then p_lng else null end;
  v_ts bigint := coalesce(p_timestamp, (extract(epoch from now()) * 1000)::bigint);
  v_is_stop boolean := (p_status = 'stop');
  v_existing public.incidents%rowtype;
  v_target_alert_id text := p_alert_id;
  v_district text;
  v_city_id text;
  v_city_name text;
  v_station_id text;
  v_station_name text;
  v_auto_officer_id text;
  v_auto_officer_name text;
  v_timeline jsonb;
  v_ping_count integer;
  v_call_attempts integer;
  v_ver_status text;
  v_inc_status text;
  v_escalated_at bigint;
  v_entry jsonb;
  v_phone_tail text := right(regexp_replace(coalesce(p_user_phone, ''), '\D', '', 'g'), 10);
  v_dup boolean := false;
begin
  if coalesce(p_gateway_key, '') <> 'hero-gateway-dev-key' then
    raise exception 'Unauthorized gateway key';
  end if;

  if v_ts < 100000000000 then
    v_ts := v_ts * 1000;
  end if;

  select * into v_existing from public.incidents where id = v_target_alert_id;

  if not found and length(v_phone_tail) >= 7 and (v_is_stop or v_target_alert_id like 'notif-%' or v_target_alert_id like 'sms-%' or v_target_alert_id like 'phone-%') then
    select * into v_existing
    from public.incidents
    where priority = 'P1'
      and status in ('Open', 'Dispatched')
      and coalesce(verification_status, 'pending_call') <> 'safe'
      and right(regexp_replace(coalesce(reporter_id, ''), '\D', '', 'g'), 10) = v_phone_tail
    order by timestamp desc
    limit 1;
    if found then
      v_target_alert_id := v_existing.id;
    end if;
  end if;

  if v_lat is not null and v_lng is not null then
    select id, name, city_id, district_id
      into v_station_id, v_station_name, v_city_id, v_district
    from public.police_stations
    where bbox_xmin is not null and bbox_xmax is not null
      and bbox_ymin is not null and bbox_ymax is not null
      and v_lng between bbox_xmin and bbox_xmax
      and v_lat between bbox_ymin and bbox_ymax
    order by ((coalesce(lat, v_lat) - v_lat) * (coalesce(lat, v_lat) - v_lat) +
              ((coalesce(lng, v_lng) - v_lng) * cos(radians(v_lat))) * ((coalesce(lng, v_lng) - v_lng) * cos(radians(v_lat)))) asc
    limit 1;

    if v_station_id is null then
      select id, name, city_id, district_id
        into v_station_id, v_station_name, v_city_id, v_district
      from public.police_stations
      where lat is not null and lng is not null
        and abs(lat - v_lat) <= 0.25 and abs(lng - v_lng) <= 0.25
      order by ((lat - v_lat) * (lat - v_lat) +
                ((lng - v_lng) * cos(radians(v_lat))) * ((lng - v_lng) * cos(radians(v_lat)))) asc
      limit 1;
    end if;
  end if;

  if v_city_id is not null then
    select name into v_city_name from public.cities where id = v_city_id limit 1;
  end if;

  if p_district_id is not null and p_district_id <> '' then
    v_district := p_district_id;
  elsif v_district is null and v_lat is not null and v_lng is not null then
    select id into v_district
    from public.districts
    order by ((center_lat - v_lat) * (center_lat - v_lat) +
              ((center_lng - v_lng) * cos(radians(v_lat))) * ((center_lng - v_lng) * cos(radians(v_lat)))) asc
    limit 1;
  end if;
  v_district := coalesce(v_district, v_existing.district_id, 'd_eluru');

  if v_existing.id is null then
    v_ping_count := 1;
    v_call_attempts := 0;
    v_ver_status := case when v_is_stop then 'safe' else coalesce(p_verification_action, 'pending_call') end;
    if p_verification_action in ('no_response', 'escalate') then
      v_ver_status := 'escalated_state';
      v_escalated_at := (extract(epoch from now()) * 1000)::bigint;
    end if;
    v_inc_status := case when p_verification_action = 'safe' then 'Closed' else 'Open' end;

    v_entry := jsonb_build_object(
      'timestamp', v_ts,
      'lat', v_lat,
      'lng', v_lng,
      'trigger', p_trigger,
      'userPhone', p_user_phone,
      'rawMessage', p_raw_message,
      'mapsUrl', p_maps_url,
      'idempotencyKey', p_idempotency_key,
      'pingCount', v_ping_count,
      'verificationStatus', v_ver_status,
      'isStopSignal', v_is_stop,
      'event', case when v_is_stop then 'Citizen Stop SOS (HERO-STOP): Reporter marked Safe' else 'SafeWalk SOS Triggered (' || coalesce(p_trigger, 'manual') || ')' end
    );

    insert into public.incidents (
      id, district_id, city_id, police_station_id, title, description, priority, status,
      location_lat, location_lng, reporter_id, assignee_id, timestamp, timeline,
      ping_count, call_attempts, verification_status, escalated_at
    )
    values (
      v_target_alert_id, v_district, v_city_id, v_station_id,
      'SafeWalk SOS (' || upper(coalesce(p_trigger, 'manual')) || '): ' || coalesce(p_user_phone, 'anonymous'),
      coalesce(nullif(p_raw_message, ''), 'Receiver Mobile Relay [' || v_target_alert_id || '] from ' || coalesce(p_user_phone, 'anonymous')),
      'P1', v_inc_status,
      v_lat, v_lng, coalesce(p_user_phone, 'anonymous'), null, v_ts, jsonb_build_array(v_entry),
      v_ping_count, v_call_attempts, v_ver_status, v_escalated_at
    );

    if not v_is_stop and v_inc_status <> 'Closed' and v_station_id is not null then
      select id, name into v_auto_officer_id, v_auto_officer_name
      from public.users
      where police_station_id = v_station_id
        and role = 'officer'
        and lower(status) in ('available', 'patrolling', 'online')
      order by last_heartbeat desc nulls last
      limit 1;

      insert into public.dispatch_assignments (
        id, incident_id, district_id, city_id, city_name,
        police_station_id, police_station_name,
        assignee_type, assignee_id, assignee_name,
        assigned_by, assigned_by_role, status, priority, notes, assigned_at, updated_at
      )
      values (
        'asg_auto_' || md5(v_target_alert_id || ':' || v_station_id),
        v_target_alert_id, v_district, v_city_id, v_city_name,
        v_station_id, v_station_name,
        case when v_auto_officer_id is not null then 'officer' else 'station' end,
        coalesce(v_auto_officer_id, v_station_id),
        coalesce(v_auto_officer_name, v_station_name),
        'system_auto_router', 'state_admin', 'assigned', 'P1',
        'Auto-assigned from State Cloud by exact GPS coordinates',
        v_ts, v_ts
      )
      on conflict (id) do nothing;
    end if;
  else
    v_timeline := coalesce(v_existing.timeline, '[]'::jsonb);
    if p_idempotency_key is not null and p_idempotency_key <> '' then
      select exists(
        select 1 from jsonb_array_elements(v_timeline) elem
        where elem->>'idempotencyKey' = p_idempotency_key
      ) into v_dup;
    end if;

    if not v_dup then
      v_ping_count := coalesce(v_existing.ping_count, 1) + (case when v_is_stop or p_verification_action is not null then 0 else 1 end);
      v_call_attempts := coalesce(v_existing.call_attempts, 0) + (case when p_verification_action in ('calling', 'no_response') then 1 else 0 end);
      v_ver_status := coalesce(v_existing.verification_status, 'pending_call');
      v_inc_status := v_existing.status;
      v_escalated_at := v_existing.escalated_at;

      if p_verification_action = 'safe' then
        v_ver_status := 'safe';
        v_inc_status := 'Closed';
      elsif p_verification_action in ('no_response', 'escalate') then
        v_ver_status := 'escalated_state';
        v_escalated_at := coalesce(v_escalated_at, (extract(epoch from now()) * 1000)::bigint);
      elsif p_verification_action = 'calling' then
        v_ver_status := 'calling';
      elsif v_is_stop and v_inc_status = 'Open' then
        v_ver_status := 'safe';
      elsif not v_is_stop and v_ping_count >= 3 and v_ver_status in ('pending_call', 'calling') then
        v_ver_status := 'escalated_state';
        v_escalated_at := coalesce(v_escalated_at, (extract(epoch from now()) * 1000)::bigint);
      end if;

      v_entry := jsonb_build_object(
        'timestamp', v_ts,
        'lat', coalesce(v_lat, v_existing.location_lat),
        'lng', coalesce(v_lng, v_existing.location_lng),
        'trigger', p_trigger,
        'userPhone', coalesce(nullif(p_user_phone, 'anonymous'), v_existing.reporter_id),
        'rawMessage', p_raw_message,
        'mapsUrl', p_maps_url,
        'idempotencyKey', p_idempotency_key,
        'pingCount', v_ping_count,
        'callAttempts', v_call_attempts,
        'verificationStatus', v_ver_status,
        'isStopSignal', v_is_stop,
        'event', case
          when p_verification_action = 'safe' then 'Reporter verified Safe by Receiver Call Queue'
          when p_verification_action in ('no_response', 'escalate') then 'No response on Receiver call — Escalated directly to Admin Panel'
          when p_verification_action = 'calling' then 'Receiver initiated callback verification'
          when v_is_stop then 'Citizen Stop SOS (HERO-STOP): Reporter marked Safe'
          else 'Location Ping'
        end
      );

      update public.incidents
      set location_lat = coalesce(p_lat, location_lat),
          location_lng = coalesce(p_lng, location_lng),
          description = coalesce(nullif(p_raw_message, ''), description),
          district_id = v_district,
          city_id = coalesce(city_id, v_city_id),
          police_station_id = coalesce(police_station_id, v_station_id),
          status = v_inc_status,
          timeline = v_timeline || jsonb_build_array(v_entry),
          ping_count = v_ping_count,
          call_attempts = v_call_attempts,
          verification_status = v_ver_status,
          escalated_at = v_escalated_at
      where id = v_target_alert_id;
    else
      v_ping_count := coalesce(v_existing.ping_count, 1);
      v_ver_status := coalesce(v_existing.verification_status, 'pending_call');
    end if;
  end if;

  return jsonb_build_object(
    'ok', true,
    'acknowledged', true,
    'deduplicated', v_dup,
    'incidentId', v_target_alert_id,
    'alertId', v_target_alert_id,
    'districtId', v_district,
    'pingCount', v_ping_count,
    'verificationStatus', v_ver_status
  );
end;
$$;

grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to authenticated, service_role;
grant execute on function public.ingest_safewalk_sos(text, text, double precision, double precision, text, text, bigint, text, text, text, text, text, text) to anon, authenticated, service_role;

