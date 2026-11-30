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

-- 2. Teams (Scoped to District)
create table if not exists public.teams (
  id text primary key,
  district_id text not null references public.districts(id) on delete cascade,
  name text not null,
  description text,
  color text not null default '#0284C7'
);

-- 3. Users (Officers, Station Commanders, District Dispatchers, State Admins)
create table if not exists public.users (
  id text primary key,
  badge_number text unique not null,
  pin_hash text not null,
  name text not null,
  role text not null check (role in ('officer', 'dispatcher', 'station_commander', 'state_admin')),
  status text not null default 'Offline',
  battery integer default 100,
  team_id text references public.teams(id) on delete set null,
  district_id text not null references public.districts(id) on delete cascade,
  police_station_id text,
  last_heartbeat bigint,
  last_lat double precision,
  last_lng double precision,
  auth_user_id uuid unique
);

-- 3B. Police Stations (APSAC + District-Created Jurisdictions)
create table if not exists public.police_stations (
  id text primary key,
  code text not null,
  name text not null,
  district_id text not null references public.districts(id) on delete cascade,
  division_name text,
  subdivision_name text,
  circle_name text,
  mandal_name text,
  village_name text,
  phone_no text,
  lat double precision not null,
  lng double precision not null,
  xmin double precision,
  ymin double precision,
  xmax double precision,
  ymax double precision,
  source text not null default 'apsac',
  status text not null default 'active' check (status in ('active', 'offline', 'standby')),
  created_by text,
  created_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);

-- 3C. District & Station Emergency Facilities (Police, CRPF, Rescue, Medical)
create table if not exists public.facilities (
  id text primary key,
  district_id text not null references public.districts(id) on delete cascade,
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
create index if not exists idx_sb_incidents_district on public.incidents(district_id, priority, timestamp desc);
create index if not exists idx_sb_incidents_priority_status on public.incidents(priority, status, timestamp desc);
create index if not exists idx_sb_users_district on public.users(district_id, role);
create index if not exists idx_sb_evidence_district on public.evidence(district_id, timestamp desc);
create index if not exists idx_sb_audit_district on public.audit_logs(district_id, timestamp desc);

-- ============================================================================
-- Row Level Security (RLS)
-- ============================================================================
alter table public.districts enable row level security;
alter table public.teams enable row level security;
alter table public.users enable row level security;
alter table public.incidents enable row level security;
alter table public.messages enable row level security;
alter table public.evidence enable row level security;
alter table public.audit_logs enable row level security;

-- Helper function: true if authenticated Supabase user is mapped as a state_admin
create or replace function public.is_state_admin()
returns boolean
language sql
stable
security definer
as $$
  select exists (
    select 1 from public.users
    where auth_user_id = auth.uid()
      and role = 'state_admin'
  );
$$;

-- State Admins can read/manage all districts, teams, users, incidents, messages, evidence, audit_logs
create policy "state_admin_all_districts" on public.districts
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

create policy "state_admin_all_teams" on public.teams
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

create policy "state_admin_all_users" on public.users
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

create policy "state_admin_all_incidents" on public.incidents
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

create policy "state_admin_all_messages" on public.messages
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

create policy "state_admin_all_evidence" on public.evidence
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

create policy "state_admin_all_audit" on public.audit_logs
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

-- Realtime publication for live State Command Center updates
alter publication supabase_realtime add table public.districts, public.incidents, public.users;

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

alter table public.police_stations enable row level security;
alter table public.facilities enable row level security;

create policy "state_admin_all_police_stations" on public.police_stations
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());

create policy "state_admin_all_facilities" on public.facilities
  for all to authenticated using (public.is_state_admin()) with check (public.is_state_admin());
alter table public.incidents add column if not exists escalated_at bigint;
alter table public.incidents add column if not exists assigned_team_id text;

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
  v_ts bigint := coalesce(p_timestamp, (extract(epoch from now()) * 1000)::bigint);
  v_is_stop boolean := (p_status = 'stop');
  v_existing public.incidents%rowtype;
  v_target_alert_id text := p_alert_id;
  v_district text;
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

  if not found and length(v_phone_tail) >= 7 and (v_target_alert_id like 'notif-%' or v_target_alert_id like 'sms-%' or v_target_alert_id like 'phone-%') then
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

  if p_district_id is not null and p_district_id <> '' then
    v_district := p_district_id;
  elsif p_lat is not null and p_lng is not null then
    select id into v_district
    from public.districts
    order by ((center_lat - p_lat) * (center_lat - p_lat) + (center_lng - p_lng) * (center_lng - p_lng)) asc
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
      'lat', p_lat,
      'lng', p_lng,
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
      id, district_id, title, description, priority, status,
      location_lat, location_lng, reporter_id, assignee_id, timestamp, timeline,
      ping_count, call_attempts, verification_status, escalated_at
    )
    values (
      v_target_alert_id, v_district,
      'SafeWalk SOS (' || upper(coalesce(p_trigger, 'manual')) || '): ' || coalesce(p_user_phone, 'anonymous'),
      coalesce(nullif(p_raw_message, ''), 'Receiver Mobile Relay [' || v_target_alert_id || '] from ' || coalesce(p_user_phone, 'anonymous')),
      'P1', v_inc_status,
      p_lat, p_lng, coalesce(p_user_phone, 'anonymous'), null, v_ts, jsonb_build_array(v_entry),
      v_ping_count, v_call_attempts, v_ver_status, v_escalated_at
    );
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
        'lat', coalesce(p_lat, v_existing.location_lat),
        'lng', coalesce(p_lng, v_existing.location_lng),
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

grant execute on function public.ingest_safewalk_sos(text, text, double precision, double precision, text, text, bigint, text, text, text) to anon, authenticated;
grant execute on function public.ingest_safewalk_sos(text, text, double precision, double precision, text, text, bigint, text, text, text, text, text, text) to anon, authenticated;

