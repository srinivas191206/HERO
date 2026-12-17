-- ============================================================================
-- HERO Supabase Cloud Seed & RPC Helpers
-- Run this AFTER supabase/schema.sql in Supabase SQL Editor.
-- ============================================================================

-- 1. Seed all 28 AP Districts (aligned with backend/src/data/apDistrictsMeta.ts; non-destructive on conflict)
insert into public.districts (id, code, name, state_name, center_lat, center_lng, status, created_at)
values
  ('d_eluru', 'ELR', 'Eluru District Hub', 'Andhra Pradesh', 16.7106, 81.0952, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_vzg',   'VZG', 'Visakhapatnam District Hub', 'Andhra Pradesh', 17.6868, 83.2185, 'provisioning', (extract(epoch from now()) * 1000)::bigint),
  ('d_rjy',   'RJY', 'Rajahmundry District Hub', 'Andhra Pradesh', 17.0005, 81.8040, 'provisioning', (extract(epoch from now()) * 1000)::bigint),
  ('d_asr',   'ASR', 'Alluri Sitharama Raju', 'Andhra Pradesh', 18.04666, 82.56352, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_akp',   'AKP', 'Anakapalli', 'Andhra Pradesh', 17.69984, 82.74683, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_atp',   'ATP', 'Ananthapuramu', 'Andhra Pradesh', 14.72476, 77.4492, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_anm',   'ANM', 'Annamayya', 'Andhra Pradesh', 13.78846, 78.55818, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_bpt',   'BPT', 'Bapatla', 'Andhra Pradesh', 15.93374, 80.45346, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_ctr',   'CTR', 'Chittoor', 'Andhra Pradesh', 13.20318, 78.99699, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_kns',   'KNS', 'Dr.B.R.Ambedkar Konaseema', 'Andhra Pradesh', 16.62438, 82.02567, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_gnt',   'GNT', 'Guntur', 'Andhra Pradesh', 16.28594, 80.46263, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_kkd',   'KKD', 'Kakinada', 'Andhra Pradesh', 17.10364, 82.25395, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_krs',   'KRS', 'Krishna', 'Andhra Pradesh', 16.23601, 81.10659, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_knl',   'KNL', 'Kurnool', 'Andhra Pradesh', 15.54841, 77.62833, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_mrk',   'MRK', 'Markapuram', 'Andhra Pradesh', 15.66464, 79.2664, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_ntr',   'NTR', 'NTR', 'Andhra Pradesh', 16.81661, 80.42786, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_ndl',   'NDL', 'Nandyal', 'Andhra Pradesh', 15.5257, 78.28881, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_pld',   'PLD', 'Palnadu', 'Andhra Pradesh', 16.32372, 79.81849, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_pvp',   'PVP', 'Parvathipuram Manyam', 'Andhra Pradesh', 18.75104, 83.45696, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_plv',   'PLV', 'Polavaram', 'Andhra Pradesh', 17.61782, 81.60943, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_pkm',   'PKM', 'Prakasam', 'Andhra Pradesh', 15.5649, 79.79308, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_nlr',   'NLR', 'Sri Potti Sriramulu Nellore', 'Andhra Pradesh', 14.55775, 79.6393, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_sss',   'SSS', 'Sri Sathya Sai', 'Andhra Pradesh', 14.16839, 77.67812, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_skl',   'SKL', 'Srikakulam', 'Andhra Pradesh', 18.62214, 84.17484, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_tpt',   'TPT', 'Tirupati', 'Andhra Pradesh', 13.88978, 79.60929, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_vzm',   'VZM', 'Vizianagaram', 'Andhra Pradesh', 18.27514, 83.42092, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_wgd',   'WGD', 'West Godavari', 'Andhra Pradesh', 16.64368, 81.5926, 'offline', (extract(epoch from now()) * 1000)::bigint),
  ('d_kdp',   'KDP', 'Y.S.R.Kadapa', 'Andhra Pradesh', 14.53919, 78.62908, 'offline', (extract(epoch from now()) * 1000)::bigint)
on conflict (id) do nothing;

-- 1B. Seed Approved Initial Reference Operational Jurisdictions (Kakinada + Aditya University)
insert into public.cities (
  id, code, name, district_id, jurisdiction_type,
  center_lat, center_lng, min_lat, max_lat, min_lng, max_lng,
  status, created_at, updated_at
)
values
  (
    'city_kkd_kakinada', 'KKD-CITY', 'Kakinada', 'd_kkd', 'city',
    16.9891, 82.2475, 16.925, 17.025, 82.200, 82.285,
    'active', (extract(epoch from now()) * 1000)::bigint, (extract(epoch from now()) * 1000)::bigint
  ),
  (
    'city_kkd_aditya_university', 'KKD-ADITYA', 'Aditya University', 'd_kkd', 'campus',
    17.08799, 82.06686, 17.078, 17.098, 82.058, 82.078,
    'active', (extract(epoch from now()) * 1000)::bigint, (extract(epoch from now()) * 1000)::bigint
  )
on conflict (id) do nothing;

-- 1C. Seed Kakinada Reference Police Stations in standby until a single pilot station is explicitly activated.
-- Aditya University campus intentionally has no invented official police station record in cloud seed.
insert into public.police_stations (
  id, code, name, district_id, city_id, division_name, subdivision_name, circle_name,
  mandal_name, village_name, lat, lng, source, status, created_by, created_at
)
values
  ('ps_kkd_one_town',   'KKD-1TOWN', 'Kakinada One Town Police Station',   'd_kkd', 'city_kkd_kakinada', 'Kakinada', 'Kakinada', 'Kakinada Town', 'Kakinada (Urban)', 'Kakinada', 16.9535, 82.2335, 'reference_seed', 'standby', 'system_seed', (extract(epoch from now()) * 1000)::bigint),
  ('ps_kkd_two_town',   'KKD-2TOWN', 'Kakinada Two Town Police Station',   'd_kkd', 'city_kkd_kakinada', 'Kakinada', 'Kakinada', 'Kakinada Town', 'Kakinada (Urban)', 'Kakinada', 16.9680, 82.2360, 'reference_seed', 'standby', 'system_seed', (extract(epoch from now()) * 1000)::bigint),
  ('ps_kkd_three_town', 'KKD-3TOWN', 'Kakinada Three Town Police Station', 'd_kkd', 'city_kkd_kakinada', 'Kakinada', 'Kakinada', 'Kakinada Town', 'Kakinada (Urban)', 'Kakinada', 16.9805, 82.2382, 'reference_seed', 'standby', 'system_seed', (extract(epoch from now()) * 1000)::bigint),
  ('ps_kkd_aditya_hackathon', 'ADITYA-HACK', 'Aditya Hackathon', 'd_kkd', 'city_kkd_aditya_university', 'Kakinada', 'Peddapuram', 'SURAMPALEM CAMPUS', 'Gandepalli', 'Surampalem', 17.0890, 82.0670, 'campus_seed', 'active', 'system_seed', (extract(epoch from now()) * 1000)::bigint)
on conflict (id) do nothing;

-- 2. Seed starter teams for Eluru / Visakhapatnam / Rajahmundry
insert into public.teams (id, district_id, name, description, color)
values
  ('t1', 'd_eluru', 'Alpha Team', 'Frontline disaster rescue team', '#00E5FF'),
  ('t2', 'd_eluru', 'Bravo Team', 'Tactical perimeter containment team', '#FFD600'),
  ('t3', 'd_eluru', 'Charlie Team', 'Command backup & medical logistics', '#00E676'),
  ('d_vzg_t1', 'd_vzg', 'Alpha Team', 'Visakhapatnam Frontline Rescue', '#00E5FF'),
  ('d_vzg_t2', 'd_vzg', 'Bravo Team', 'Visakhapatnam Perimeter Containment', '#FFD600'),
  ('d_rjy_t1', 'd_rjy', 'Alpha Team', 'Rajahmundry Frontline Rescue', '#00E5FF')
on conflict (id) do nothing;

-- 3. RPC Helper: Assign District / City / Station Personnel with real bcrypt ($2a$10$) PIN hash
-- Compatible with backend bcryptjs.compareSync() when exported offline!
create or replace function public.assign_district_user(
  p_badge_number text,
  p_name text,
  p_pin text,
  p_role text,
  p_district_id text,
  p_team_id text default null,
  p_city_id text default null,
  p_police_station_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_id text;
  v_pin_hash text;
  v_resolved_city_id text := p_city_id;
  v_station_city_id text;
  v_station_district_id text;
  v_city_district_id text;
begin
  if not public.is_state_admin() then
    raise exception 'Forbidden: state_admin role required';
  end if;

  if p_role not in ('officer', 'dispatcher', 'city_commander', 'city_dispatcher', 'station_commander') then
    raise exception 'Invalid role: must be officer, dispatcher, city_commander, city_dispatcher, or station_commander';
  end if;

  if p_police_station_id is not null then
    select district_id, city_id into v_station_district_id, v_station_city_id
    from public.police_stations where id = p_police_station_id;
    if not found or v_station_district_id <> p_district_id then
      raise exception 'Invalid station assignment: station must belong to target district';
    end if;
    if v_resolved_city_id is null then
      v_resolved_city_id := v_station_city_id;
    elsif v_station_city_id is not null and v_station_city_id <> v_resolved_city_id then
      raise exception 'Invalid station assignment: station belongs to a different city';
    end if;
  end if;

  if v_resolved_city_id is not null then
    select district_id into v_city_district_id from public.cities where id = v_resolved_city_id;
    if not found or v_city_district_id <> p_district_id then
      raise exception 'Invalid city assignment: jurisdiction must belong to target district';
    end if;
  end if;

  if p_role in ('city_commander', 'city_dispatcher') and v_resolved_city_id is null then
    raise exception 'City role requires valid p_city_id assignment';
  end if;

  if p_role = 'station_commander' and p_police_station_id is null then
    raise exception 'station_commander requires valid p_police_station_id assignment';
  end if;

  v_id := 'u_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  v_pin_hash := crypt(p_pin, gen_salt('bf', 10));

  insert into public.users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, city_id, police_station_id, last_heartbeat)
  values (v_id, trim(p_badge_number), v_pin_hash, trim(p_name), p_role, 'Offline', 100, p_team_id, p_district_id, v_resolved_city_id, p_police_station_id, (extract(epoch from now()) * 1000)::bigint);

  return jsonb_build_object(
    'id', v_id,
    'badgeNumber', trim(p_badge_number),
    'name', trim(p_name),
    'role', p_role,
    'districtId', p_district_id,
    'cityId', v_resolved_city_id,
    'policeStationId', p_police_station_id,
    'teamId', p_team_id,
    'status', 'Offline'
  );
end;
$$;

grant execute on function public.assign_district_user(text, text, text, text, text, text, text, text) to authenticated;

-- ============================================================================
-- 4. Link State Admin account (already applied for admin@herolab.in):
-- ============================================================================
-- insert into public.users (id, badge_number, pin_hash, name, role, status, battery, district_id, auth_user_id)
-- select
--   'u_state1',
--   'state_admin',
--   crypt('police', gen_salt('bf', 10)),
--   'AP State Command Admin',
--   'state_admin',
--   'Available',
--   100,
--   'd_eluru',
--   id
-- from auth.users
-- where email = 'admin@herolab.in'
-- on conflict (id) do update set auth_user_id = excluded.auth_user_id, role = 'state_admin';
