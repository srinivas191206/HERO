import db from '../../config/db';
import { AuthoritativeScope } from '../../auth/permissions';

export const R2_FORMULA_DOC =
  'S_i(t) = W_type(i) + 4 * min(peopleAffected, 25) + 1.5 * min(waitingMinutes, 60); ' +
  'T_ui = 60 * ((haversineKm * 1.30) / unitSpeedKmh); ' +
  'U_ui = 1.5 * S_i - 8.0 * T_ui + 250; ' +
  'Duplicate flagged when distance <= 200 m and |tA - tB| <= 10 min.';

const EARTH_RADIUS_M = 6_371_000;
const ROAD_TORTUOSITY = 1.3;

export const INCIDENT_TYPE_WEIGHTS: Record<string, number> = {
  medical: 45,
  collapse: 42,
  fire: 40,
  flood: 35,
  landslide: 34,
  accident: 30,
  law_order: 24,
  other: 18
};

export const UNIT_SPEEDS_KMH: Record<string, number> = {
  ambulance: 42,
  patrol: 40,
  general: 36,
  rescue: 32,
  fire: 32
};

export const UNIT_SUITABILITY: Record<string, Set<string>> = {
  ambulance: new Set(['medical', 'collapse', 'flood', 'landslide', 'accident', 'other']),
  patrol: new Set(['medical', 'accident', 'law_order', 'other']),
  general: new Set(Object.keys(INCIDENT_TYPE_WEIGHTS)),
  rescue: new Set(Object.keys(INCIDENT_TYPE_WEIGHTS)),
  fire: new Set(['fire', 'collapse', 'flood', 'landslide', 'other'])
};

export type UnitClass = keyof typeof UNIT_SPEEDS_KMH;

export interface R2PriorityBreakdown {
  score: number;
  typeWeight: number;
  peopleTerm: number;
  waitingTerm: number;
  waitingMinutes: number;
}

export interface R2IncidentInput {
  id: string;
  referenceNumber?: string | null;
  title?: string;
  incidentType?: string | null;
  category?: string | null;
  priority?: string | null;
  peopleAffected?: number | null;
  lat?: number | null;
  lng?: number | null;
  createdAtMs: number;
}

export interface R2UnitInput {
  id: string;
  name?: string;
  unitType: string;
  lat: number;
  lng: number;
}

export interface R2DuplicateCandidate {
  incidentAId: string;
  incidentARef?: string | null;
  incidentBId: string;
  incidentBRef?: string | null;
  distanceMeters: number;
  timeDiffMinutes: number;
  reason: string;
}

export interface R2AssignmentMatch {
  unitId: string;
  unitName?: string;
  unitType: string;
  incidentId: string;
  incidentRef?: string | null;
  distanceMeters: number;
  travelTimeMinutes: number;
  utility: number;
}

export interface R2SimulationResult {
  incidentCount: number;
  unitCount: number;
  seed: number;
  solver: 'exact_bipartite';
  formula: string;
  fcfs: {
    avgResponseMinutes: number;
    priorityWeightedResponseMinutes: number;
    assignedCount: number;
  };
  r2: {
    avgResponseMinutes: number;
    priorityWeightedResponseMinutes: number;
    assignedCount: number;
  };
  improvementPct: number;
  weightedImprovementPct: number;
  targetMet: boolean;
  duplicateCandidates: R2DuplicateCandidate[];
  sampleAssignments: Array<{
    incidentId: string;
    unitId: string;
    priorityScore: number;
    waitMinutes: number;
    travelMinutes: number;
    responseMinutes: number;
  }>;
}

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const phi1 = (lat1 * Math.PI) / 180;
  const lam1 = (lng1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const lam2 = (lng2 * Math.PI) / 180;
  const dPhi = phi2 - phi1;
  const dLam = lam2 - lam1;
  const a =
    Math.sin(dPhi / 2) * Math.sin(dPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLam / 2) * Math.sin(dLam / 2);
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

export function estimateTravelTimeMinutes(distanceMeters: number, unitType: string): number {
  const speed = UNIT_SPEEDS_KMH[unitType] ?? UNIT_SPEEDS_KMH.general;
  return 60 * (((distanceMeters / 1000) * ROAD_TORTUOSITY) / speed);
}

export function normalizeIncidentType(
  incidentType?: string | null,
  category?: string | null,
  priority?: string | null
): { resolvedKey: string; isLegacyP1Sos: boolean } {
  const rawType = (incidentType || '').trim().toLowerCase();
  const rawCat = (category || '').trim().toLowerCase();
  if (rawType in INCIDENT_TYPE_WEIGHTS) {
    return { resolvedKey: rawType, isLegacyP1Sos: false };
  }
  if (
    (priority || '').toUpperCase() === 'P1' &&
    (!rawType || rawType === 'sos' || rawCat === 'sos')
  ) {
    return { resolvedKey: 'sos', isLegacyP1Sos: true };
  }
  if (rawCat in INCIDENT_TYPE_WEIGHTS) {
    return { resolvedKey: rawCat, isLegacyP1Sos: false };
  }
  return { resolvedKey: 'other', isLegacyP1Sos: false };
}

export function isUnitSuitable(unitType: string, incidentType?: string | null, category?: string | null): boolean {
  const allowed = UNIT_SUITABILITY[unitType] ?? UNIT_SUITABILITY.general;
  const raw = (incidentType || category || 'other').trim().toLowerCase();
  const norm = raw in INCIDENT_TYPE_WEIGHTS ? raw : 'other';
  return allowed.has(norm);
}

export function computePriorityScore(
  input: Pick<R2IncidentInput, 'incidentType' | 'category' | 'priority' | 'peopleAffected' | 'createdAtMs'>,
  nowMs: number = Date.now()
): R2PriorityBreakdown {
  const { resolvedKey, isLegacyP1Sos } = normalizeIncidentType(
    input.incidentType,
    input.category,
    input.priority
  );
  const typeWeight = isLegacyP1Sos
    ? 40
    : (INCIDENT_TYPE_WEIGHTS[resolvedKey] ?? INCIDENT_TYPE_WEIGHTS.other);

  const peopleClamped = Math.min(Math.max(0, Math.round(Number(input.peopleAffected) || 0)), 25);
  const peopleTerm = 4 * peopleClamped;

  const waitingMinutes = Math.max(0, (nowMs - input.createdAtMs) / 60_000);
  const waitingTerm = 1.5 * Math.min(waitingMinutes, 60);

  return {
    score: Math.round((typeWeight + peopleTerm + waitingTerm) * 100) / 100,
    typeWeight,
    peopleTerm: Math.round(peopleTerm * 100) / 100,
    waitingTerm: Math.round(waitingTerm * 100) / 100,
    waitingMinutes: Math.round(waitingMinutes * 100) / 100
  };
}

export function findDuplicateCandidates(
  incidents: R2IncidentInput[],
  maxDistanceMeters: number = 200,
  maxTimeDiffMinutes: number = 10
): R2DuplicateCandidate[] {
  const out: R2DuplicateCandidate[] = [];
  for (let i = 0; i < incidents.length; i++) {
    const a = incidents[i];
    if (typeof a.lat !== 'number' || typeof a.lng !== 'number' || !Number.isFinite(a.lat) || !Number.isFinite(a.lng)) {
      continue;
    }
    for (let j = i + 1; j < incidents.length; j++) {
      const b = incidents[j];
      if (typeof b.lat !== 'number' || typeof b.lng !== 'number' || !Number.isFinite(b.lat) || !Number.isFinite(b.lng)) {
        continue;
      }
      const distM = haversineMeters(a.lat, a.lng, b.lat, b.lng);
      if (distM > maxDistanceMeters) continue;

      const diffMin = Math.abs(a.createdAtMs - b.createdAtMs) / 60_000;
      if (diffMin > maxTimeDiffMinutes) continue;

      const roundedDist = Math.round(distM * 10) / 10;
      const roundedDiff = Math.round(diffMin * 100) / 100;
      out.push({
        incidentAId: a.id,
        incidentARef: a.referenceNumber || null,
        incidentBId: b.id,
        incidentBRef: b.referenceNumber || null,
        distanceMeters: roundedDist,
        timeDiffMinutes: roundedDiff,
        reason: `Within ${roundedDist} m (<= ${maxDistanceMeters} m) and ${roundedDiff.toFixed(1)} min (<= ${maxTimeDiffMinutes} min)`
      });
    }
  }
  return out;
}

interface FlowEdge {
  to: number;
  cap: number;
  cost: number;
  rev: number;
}

/**
 * Exact maximum-weight bipartite matching (equivalent to binary MILP with <= 1 constraints)
 * using successive shortest augmenting paths with SPFA.
 */
export function solveOptimalAssignment(
  units: R2UnitInput[],
  incidents: Array<R2IncidentInput & { priorityScore: number }>
): R2AssignmentMatch[] {
  const validIncidents = incidents.filter(
    (inc) =>
      typeof inc.lat === 'number' &&
      typeof inc.lng === 'number' &&
      Number.isFinite(inc.lat) &&
      Number.isFinite(inc.lng)
  );
  if (units.length === 0 || validIncidents.length === 0) return [];

  const nu = units.length;
  const ni = validIncidents.length;
  const source = 0;
  const uOff = 1;
  const iOff = 1 + nu;
  const sink = 1 + nu + ni;
  const nNodes = sink + 1;

  const adj: FlowEdge[][] = Array.from({ length: nNodes }, () => []);
  const addEdge = (from: number, to: number, cap: number, cost: number): number => {
    adj[from].push({ to, cap, cost, rev: adj[to].length });
    adj[to].push({ to: from, cap: 0, cost: -cost, rev: adj[from].length - 1 });
    return adj[from].length - 1;
  };

  for (let ui = 0; ui < nu; ui++) addEdge(source, uOff + ui, 1, 0);
  for (let ii = 0; ii < ni; ii++) addEdge(iOff + ii, sink, 1, 0);

  const pairEdges: Array<{
    ui: number;
    ii: number;
    edgeIdx: number;
    distanceMeters: number;
    travelTimeMinutes: number;
    utility: number;
  }> = [];

  for (let ui = 0; ui < nu; ui++) {
    const u = units[ui];
    for (let ii = 0; ii < ni; ii++) {
      const inc = validIncidents[ii];
      if (!isUnitSuitable(u.unitType, inc.incidentType, inc.category)) continue;
      const distM = haversineMeters(u.lat, u.lng, inc.lat!, inc.lng!);
      const travelMin = estimateTravelTimeMinutes(distM, u.unitType);
      const utility = 1.5 * inc.priorityScore - 8.0 * travelMin + 250;
      if (utility <= 0) continue;
      const edgeIdx = addEdge(uOff + ui, iOff + ii, 1, -utility);
      pairEdges.push({
        ui,
        ii,
        edgeIdx,
        distanceMeters: distM,
        travelTimeMinutes: travelMin,
        utility
      });
    }
  }

  const INF = 1e18;
  while (true) {
    const dist = new Array<number>(nNodes).fill(INF);
    const parentNode = new Array<number>(nNodes).fill(-1);
    const parentEdge = new Array<number>(nNodes).fill(-1);
    const inQueue = new Array<boolean>(nNodes).fill(false);
    const queue: number[] = [source];
    dist[source] = 0;

    for (let head = 0; head < queue.length; head++) {
      const v = queue[head];
      inQueue[v] = false;
      const edges = adj[v];
      for (let ei = 0; ei < edges.length; ei++) {
        const e = edges[ei];
        if (e.cap > 0 && dist[v] + e.cost < dist[e.to] - 1e-9) {
          dist[e.to] = dist[v] + e.cost;
          parentNode[e.to] = v;
          parentEdge[e.to] = ei;
          if (!inQueue[e.to]) {
            queue.push(e.to);
            inQueue[e.to] = true;
          }
        }
      }
    }

    if (dist[sink] >= -1e-9) break;

    let cur = sink;
    while (cur !== source) {
      const p = parentNode[cur];
      const ei = parentEdge[cur];
      const edge = adj[p][ei];
      edge.cap -= 1;
      adj[cur][edge.rev].cap += 1;
      cur = p;
    }
  }

  const matches: R2AssignmentMatch[] = [];
  for (const p of pairEdges) {
    if (adj[uOff + p.ui][p.edgeIdx].cap === 0) {
      const u = units[p.ui];
      const inc = validIncidents[p.ii];
      matches.push({
        unitId: u.id,
        unitName: u.name,
        unitType: u.unitType,
        incidentId: inc.id,
        incidentRef: inc.referenceNumber || null,
        distanceMeters: Math.round(p.distanceMeters * 10) / 10,
        travelTimeMinutes: Math.round(p.travelTimeMinutes * 100) / 100,
        utility: Math.round(p.utility * 100) / 100
      });
    }
  }
  return matches;
}

/** Deterministic PRNG (Mulberry32) for repeatable simulation benchmarks */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface SimIncident extends R2IncidentInput {
  arrivedMin: number;
  serviceMin: number;
}

interface SimUnit extends R2UnitInput {
  freeAtMin: number;
}

export class R2PriorityService {
  /**
   * Purely read-only advisory triage over open unmerged incidents and available officers in scope.
   */
  static triageScope(scope: AuthoritativeScope, nowMs: number = Date.now()) {
    const incConds = [
      'district_id = ?',
      "status IN ('Open', 'Dispatched')",
      'merged_into_incident_id IS NULL'
    ];
    const incParams: any[] = [scope.districtId];
    if (scope.policeStationId) {
      incConds.push('police_station_id = ?');
      incParams.push(scope.policeStationId);
    } else if (scope.cityId) {
      incConds.push('city_id = ?');
      incParams.push(scope.cityId);
    }

    const incRows = db
      .prepare(
        `SELECT id, reference_number as referenceNumber, title, category,
                incident_type as incidentType, priority, COALESCE(people_affected, 0) as peopleAffected,
                location_lat as lat, location_lng as lng, timestamp as createdAtMs
         FROM incidents
         WHERE ${incConds.join(' AND ')}
         ORDER BY timestamp DESC
         LIMIT 100`
      )
      .all(...incParams) as R2IncidentInput[];

    const scoredIncidents = incRows
      .map((row) => {
        const breakdown = computePriorityScore(row, nowMs);
        return { ...row, ...breakdown, priorityScore: breakdown.score };
      })
      .sort((a, b) => b.priorityScore - a.priorityScore);

    const offConds = [
      "u.role = 'officer'",
      'u.district_id = ?',
      "u.status IN ('Available', 'Patrolling')",
      'COALESCE(u.account_active, 1) = 1'
    ];
    const offParams: any[] = [scope.districtId];
    if (scope.policeStationId) {
      offConds.push('u.police_station_id = ?');
      offParams.push(scope.policeStationId);
    } else if (scope.cityId) {
      offConds.push('(u.city_id = ? OR ps.city_id = ?)');
      offParams.push(scope.cityId, scope.cityId);
    }

    const offRows = db
      .prepare(
        `SELECT u.id, u.name, u.police_station_id as policeStationId,
                t.name as teamName, t.description as teamDesc,
                ps.lat as stationLat, ps.lng as stationLng,
                (SELECT COUNT(*) FROM dispatch_assignments da
                 WHERE da.assignee_id = u.id AND da.assignee_type = 'officer'
                   AND da.status IN ('pending', 'assigned', 'acknowledged', 'en_route', 'on_scene')) as activeCount
         FROM users u
         LEFT JOIN teams t ON u.team_id = t.id
         LEFT JOIN police_stations ps ON u.police_station_id = ps.id
         WHERE ${offConds.join(' AND ')}
         LIMIT 50`
      )
      .all(...offParams) as Array<{
      id: string;
      name: string;
      policeStationId: string | null;
      teamName?: string | null;
      teamDesc?: string | null;
      stationLat: number | null;
      stationLng: number | null;
      activeCount: number;
    }>;

    const inferUnitType = (row: { name: string; teamName?: string | null; teamDesc?: string | null }): string => {
      const text = `${row.name || ''} ${row.teamName || ''} ${row.teamDesc || ''}`.toLowerCase();
      if (text.includes('fire')) return 'fire';
      if (text.includes('ambul') || text.includes('medic') || text.includes('ems')) return 'ambulance';
      if (text.includes('rescue') || text.includes('disaster') || text.includes('ndrf') || text.includes('sdrf')) return 'rescue';
      if (text.includes('traffic') || text.includes('patrol')) return 'patrol';
      // Multi-purpose police field unit — eligible for all incident categories
      return 'general';
    };

    const units: R2UnitInput[] = [];
    for (const off of offRows) {
      if (off.activeCount > 0) continue;
      const gps = db
        .prepare('SELECT latitude, longitude FROM gps_logs WHERE officer_id = ? ORDER BY timestamp DESC LIMIT 1')
        .get(off.id) as { latitude: number; longitude: number } | undefined;
      const lat = gps?.latitude ?? off.stationLat;
      const lng = gps?.longitude ?? off.stationLng;
      if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
        continue;
      }
      units.push({ id: off.id, name: off.name, unitType: inferUnitType(off), lat, lng });
    }

    const proposedAssignments = solveOptimalAssignment(units, scoredIncidents);
    const duplicateCandidates = findDuplicateCandidates(incRows);

    return {
      advisoryOnly: true,
      formula: R2_FORMULA_DOC,
      evaluatedAt: nowMs,
      totalOpenIncidents: scoredIncidents.length,
      availableUnitsCount: units.length,
      prioritizedIncidents: scoredIncidents.slice(0, 30),
      proposedAssignments,
      duplicateCandidates
    };
  }

  /**
   * Self-contained 30-incident / 6-unit simulation comparing FCFS against R2 MILP allocation.
   * Performs zero database writes.
   */
  static runSimulation(opts?: {
    incidentCount?: number;
    unitCount?: number;
    seed?: number;
  }): R2SimulationResult {
    const incidentCount = Math.min(Math.max(Math.round(opts?.incidentCount ?? 30), 6), 120);
    const unitCount = Math.min(Math.max(Math.round(opts?.unitCount ?? 6), 2), 30);
    const seed = Math.round(opts?.seed ?? 42);
    const rng = createRng(seed);
    const baseTimeMs = 1_766_100_000_000;

    const unitTemplates: Array<{ id: string; unitType: UnitClass; lat: number; lng: number }> = [
      { id: 'UNIT-AMB-1', unitType: 'ambulance', lat: 16.968, lng: 82.238 },
      { id: 'UNIT-PAT-1', unitType: 'patrol', lat: 16.952, lng: 82.225 },
      { id: 'UNIT-FIRE-1', unitType: 'fire', lat: 16.985, lng: 82.248 },
      { id: 'UNIT-RES-1', unitType: 'rescue', lat: 17.015, lng: 82.21 },
      { id: 'UNIT-GEN-1', unitType: 'general', lat: 17.055, lng: 82.125 },
      { id: 'UNIT-AMB-2', unitType: 'ambulance', lat: 17.082, lng: 82.075 }
    ];

    const baseUnits: R2UnitInput[] = Array.from({ length: unitCount }, (_, idx) => {
      const tpl = unitTemplates[idx % unitTemplates.length];
      return {
        id: idx < unitTemplates.length ? tpl.id : `UNIT-EXTRA-${idx + 1}`,
        unitType: tpl.unitType,
        lat: tpl.lat + (idx < unitTemplates.length ? 0 : (rng() - 0.5) * 0.04),
        lng: tpl.lng + (idx < unitTemplates.length ? 0 : (rng() - 0.5) * 0.04)
      };
    });

    const typesPool = ['medical', 'collapse', 'fire', 'flood', 'landslide', 'accident', 'law_order', 'other'];
    const baseIncidents: SimIncident[] = [];
    for (let idx = 0; idx < incidentCount; idx++) {
      let arrivedMin = Math.round((Math.floor(idx / 5) * 3.5 + rng() * 2.8) * 100) / 100;
      let lat = 16.935 + rng() * 0.155;
      let lng = 82.07 + rng() * 0.19;
      let incType = typesPool[Math.floor(rng() * typesPool.length)];
      let people = 1 + Math.floor(rng() * 22);

      // Guarantee a realistic spatiotemporal duplicate pair (<= 200 m and <= 10 min)
      if (idx === 12 && baseIncidents[11]) {
        const prev = baseIncidents[11];
        lat = (prev.lat ?? 17.0) + 0.00085;
        lng = (prev.lng ?? 82.15) + 0.00055;
        arrivedMin = prev.arrivedMin + 4.0;
        incType = prev.incidentType || 'medical';
        people = prev.peopleAffected ?? 4;
      }

      baseIncidents.push({
        id: `SIM-${String(idx + 1).padStart(2, '0')}`,
        incidentType: incType,
        peopleAffected: people,
        lat: Math.round(lat * 1_000_000) / 1_000_000,
        lng: Math.round(lng * 1_000_000) / 1_000_000,
        arrivedMin,
        createdAtMs: baseTimeMs + Math.round(arrivedMin * 60_000),
        serviceMin: 12 + (idx % 4) * 2
      });
    }
    baseIncidents.sort((a, b) => a.arrivedMin - b.arrivedMin);

    const simulatePolicy = (policy: 'fcfs' | 'r2') => {
      const units: SimUnit[] = baseUnits.map((u) => ({ ...u, freeAtMin: 0 }));
      let pending: SimIncident[] = baseIncidents.map((inc) => ({ ...inc }));
      const completed: Array<{
        incidentId: string;
        unitId: string;
        priorityScore: number;
        waitMinutes: number;
        travelMinutes: number;
        responseMinutes: number;
      }> = [];

      let tNow = 0;
      while (pending.length > 0) {
        const arrived = pending.filter((inc) => inc.arrivedMin <= tNow + 1e-9);
        const freeUnits = units.filter((u) => u.freeAtMin <= tNow + 1e-9);

        const hasEligible = freeUnits.some((u) =>
          arrived.some((inc) => isUnitSuitable(u.unitType, inc.incidentType))
        );

        if (!hasEligible) {
          const nextArr = pending.filter((inc) => inc.arrivedMin > tNow + 1e-9).map((i) => i.arrivedMin);
          const nextFree = units.filter((u) => u.freeAtMin > tNow + 1e-9).map((u) => u.freeAtMin);
          const candidates = [...nextArr, ...nextFree];
          if (candidates.length === 0) break;
          tNow = Math.min(...candidates);
          continue;
        }

        if (policy === 'fcfs') {
          let assignedAny = false;
          for (const inc of arrived) {
            const freeIdx = freeUnits.findIndex((u) => isUnitSuitable(u.unitType, inc.incidentType));
            if (freeIdx === -1) continue;
            const u = freeUnits.splice(freeIdx, 1)[0];
            const distM = haversineMeters(u.lat, u.lng, inc.lat!, inc.lng!);
            const travelMin = estimateTravelTimeMinutes(distM, u.unitType);
            const waitMin = Math.max(0, tNow - inc.arrivedMin);
            const respMin = waitMin + travelMin;
            const score = computePriorityScore(inc, baseTimeMs + tNow * 60_000).score;

            completed.push({
              incidentId: inc.id,
              unitId: u.id,
              priorityScore: score,
              waitMinutes: Math.round(waitMin * 100) / 100,
              travelMinutes: Math.round(travelMin * 100) / 100,
              responseMinutes: Math.round(respMin * 100) / 100
            });
            u.freeAtMin = tNow + travelMin + inc.serviceMin;
            u.lat = inc.lat!;
            u.lng = inc.lng!;
            pending = pending.filter((p) => p.id !== inc.id);
            assignedAny = true;
          }
          if (!assignedAny) tNow += 0.5;
        } else {
          const nowMs = baseTimeMs + tNow * 60_000;
          const scoredArrived = arrived.map((inc) => ({
            ...inc,
            priorityScore: computePriorityScore(inc, nowMs).score
          }));
          const matches = solveOptimalAssignment(freeUnits, scoredArrived);
          if (matches.length === 0) {
            const nextFree = units.filter((u) => u.freeAtMin > tNow + 1e-9).map((u) => u.freeAtMin);
            if (nextFree.length === 0) break;
            tNow = Math.min(...nextFree);
            continue;
          }

          const unitMap = new Map(units.map((u) => [u.id, u]));
          const incMap = new Map(scoredArrived.map((i) => [i.id, i]));
          for (const m of matches) {
            const u = unitMap.get(m.unitId)!;
            const inc = incMap.get(m.incidentId)!;
            const waitMin = Math.max(0, tNow - inc.arrivedMin);
            const travelMin = m.travelTimeMinutes;
            const respMin = waitMin + travelMin;
            completed.push({
              incidentId: inc.id,
              unitId: u.id,
              priorityScore: inc.priorityScore,
              waitMinutes: Math.round(waitMin * 100) / 100,
              travelMinutes: Math.round(travelMin * 100) / 100,
              responseMinutes: Math.round(respMin * 100) / 100
            });
            u.freeAtMin = tNow + travelMin + inc.serviceMin;
            u.lat = inc.lat!;
            u.lng = inc.lng!;
            pending = pending.filter((p) => p.id !== inc.id);
          }
        }
      }

      const avg =
        completed.reduce((sum, item) => sum + item.responseMinutes, 0) / Math.max(1, completed.length);
      const totalScore = completed.reduce((sum, item) => sum + item.priorityScore, 0) || 1;
      const weighted =
        completed.reduce((sum, item) => sum + item.responseMinutes * item.priorityScore, 0) / totalScore;

      return {
        avgResponseMinutes: Math.round(avg * 100) / 100,
        priorityWeightedResponseMinutes: Math.round(weighted * 100) / 100,
        assignedCount: completed.length,
        completed
      };
    };

    const fcfs = simulatePolicy('fcfs');
    const r2 = simulatePolicy('r2');
    const improvementPct =
      Math.round((((fcfs.avgResponseMinutes - r2.avgResponseMinutes) / (fcfs.avgResponseMinutes || 1)) * 100) * 100) /
      100;
    const weightedImprovementPct =
      Math.round(
        (((fcfs.priorityWeightedResponseMinutes - r2.priorityWeightedResponseMinutes) /
          (fcfs.priorityWeightedResponseMinutes || 1)) *
          100) *
          100
      ) / 100;

    return {
      incidentCount,
      unitCount,
      seed,
      solver: 'exact_bipartite',
      formula: R2_FORMULA_DOC,
      fcfs: {
        avgResponseMinutes: fcfs.avgResponseMinutes,
        priorityWeightedResponseMinutes: fcfs.priorityWeightedResponseMinutes,
        assignedCount: fcfs.assignedCount
      },
      r2: {
        avgResponseMinutes: r2.avgResponseMinutes,
        priorityWeightedResponseMinutes: r2.priorityWeightedResponseMinutes,
        assignedCount: r2.assignedCount
      },
      improvementPct,
      weightedImprovementPct,
      targetMet: improvementPct >= 20,
      duplicateCandidates: findDuplicateCandidates(baseIncidents),
      sampleAssignments: r2.completed.slice(0, 10)
    };
  }
}
