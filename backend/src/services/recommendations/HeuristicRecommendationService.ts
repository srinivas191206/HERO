import { IRecommendationService, BackupRecommendation, RiskProfile } from './IRecommendationService';
import db from '../../config/db';
import { User, Team } from '../../types';

// Distance calculation using Haversine Formula
function calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371; // Radius of the Earth in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
    Math.cos((lat2 * Math.PI) / 180) *
    Math.sin(dLon / 2) *
    Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export interface ScopedResourceRecommendation {
  resourceType: 'officer' | 'team' | 'station';
  id: string;
  name: string;
  subtitle: string;
  availability: 'available' | 'busy' | 'unavailable' | 'unknown';
  activeAssignmentCount: number;
  distanceKm: number | null;
  hasVerifiedGps: boolean;
  policeStationId?: string | null;
  policeStationName?: string | null;
  teamId?: string | null;
  reasons: string[];
}

export class HeuristicRecommendationService implements IRecommendationService {
  async getBackupRecommendations(
    incidentId: string,
    scope?: { cityId?: string | null; policeStationId?: string | null }
  ): Promise<BackupRecommendation> {
    const incident = db
      .prepare(
        `SELECT location_lat as lat, location_lng as lng, reporter_id as reporterId,
                district_id as districtId, city_id as cityId, police_station_id as policeStationId, priority
         FROM incidents WHERE id = ?`
      )
      .get(incidentId) as
      | {
          lat: number | null;
          lng: number | null;
          reporterId: string;
          districtId: string;
          cityId?: string | null;
          policeStationId?: string | null;
          priority: string;
        }
      | undefined;

    if (!incident) {
      return { incidentId, recommendedOfficers: [], recommendedTeams: [] };
    }

    const { lat, lng, reporterId, districtId } = incident;
    const hasIncidentCoords = lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng);

    const conditions = [
      "u.role = 'officer'",
      'u.district_id = ?',
      "u.status NOT IN ('Offline', 'Lost Connection', 'Emergency')",
      'u.id != ?'
    ];
    const params: any[] = [districtId, reporterId];

    const effectiveStationId = scope?.policeStationId || incident.policeStationId || null;
    const effectiveCityId = scope?.cityId || incident.cityId || null;

    if (scope?.policeStationId) {
      conditions.push('u.police_station_id = ?');
      params.push(scope.policeStationId);
    } else if (effectiveCityId) {
      conditions.push(
        '(u.city_id = ? OR u.police_station_id IN (SELECT id FROM police_stations WHERE city_id = ?))'
      );
      params.push(effectiveCityId, effectiveCityId);
    }

    const officers = db
      .prepare(
        `SELECT u.id, u.badge_number as badgeNumber, u.name, u.status, u.battery, u.team_id as teamId,
                u.district_id as districtId, u.city_id as cityId, u.police_station_id as policeStationId,
                ps.name as policeStationName, u.role, u.last_heartbeat as lastHeartbeat,
                (SELECT COUNT(*) FROM dispatch_assignments da
                 WHERE da.assignee_id = u.id
                   AND da.assignee_type = 'officer'
                   AND da.status IN ('pending', 'assigned', 'acknowledged', 'en_route', 'on_scene', 'assistance_provided')) as activeAssignments
         FROM users u
         LEFT JOIN police_stations ps ON u.police_station_id = ps.id
         WHERE ${conditions.join(' AND ')}`
      )
      .all(...params) as Array<User & { policeStationName?: string | null; activeAssignments: number }>;

    const scoredOfficers: Array<{
      officer: User & { policeStationName?: string | null; activeAssignments: number };
      distanceKm: number | null;
      score: number;
    }> = [];

    for (const officer of officers) {
      const lastGps = db
        .prepare(
          `SELECT latitude, longitude FROM gps_logs WHERE officer_id = ? ORDER BY timestamp DESC LIMIT 1`
        )
        .get(officer.id) as { latitude: number; longitude: number } | undefined;

      const dist =
        hasIncidentCoords && lastGps ? calculateDistance(lat!, lng!, lastGps.latitude, lastGps.longitude) : null;

      // Prefer zero active assignments and same station, then shortest verified distance
      let score = 0;
      if (officer.activeAssignments === 0 && ['Available', 'Patrolling'].includes(officer.status)) score -= 1000;
      if (effectiveStationId && officer.policeStationId === effectiveStationId) score -= 200;
      if (dist !== null) score += dist;
      else score += 100;

      scoredOfficers.push({ officer, distanceKm: dist, score });
    }

    scoredOfficers.sort((a, b) => a.score - b.score);

    const recommendedOfficers = scoredOfficers.slice(0, 5).map(({ officer, distanceKm }) => {
      const reasons: string[] = [];
      if (officer.activeAssignments === 0 && ['Available', 'Patrolling'].includes(officer.status)) {
        reasons.push(`Status: ${officer.status}, 0 active assignments`);
      } else {
        reasons.push(`${officer.status} (${officer.activeAssignments} active assignment(s))`);
      }
      if (effectiveStationId && officer.policeStationId === effectiveStationId) {
        reasons.push(`Assigned to incident station (${officer.policeStationName || effectiveStationId})`);
      }
      if (distanceKm !== null) {
        reasons.push(`${Math.round(distanceKm * 100) / 100} km from last GPS fix`);
      } else {
        reasons.push('GPS distance unavailable');
      }

      const safeOfficer = {
        id: officer.id,
        badgeNumber: officer.badgeNumber,
        name: officer.name,
        role: officer.role,
        status: officer.status,
        battery: officer.battery,
        teamId: officer.teamId,
        districtId: officer.districtId,
        cityId: officer.cityId || null,
        policeStationId: officer.policeStationId || null,
        lastHeartbeat: officer.lastHeartbeat
      };

      return {
        officer: safeOfficer,
        // Never fabricate distance or ETA when GPS is unavailable
        distanceKm: distanceKm !== null ? Math.round(distanceKm * 100) / 100 : (null as unknown as number),
        estimatedResponseTimeMins:
          distanceKm !== null ? Math.max(1, Math.round(distanceKm / 0.5)) : (null as unknown as number),
        reason: reasons.join('; ')
      };
    });

    const teamConds = ['district_id = ?'];
    const teamParams: any[] = [districtId];
    if (effectiveCityId) {
      teamConds.push('(city_id = ? OR city_id IS NULL)');
      teamParams.push(effectiveCityId);
    }

    const teams = db
      .prepare(`SELECT id, name, description, color, district_id as districtId, city_id as cityId FROM teams WHERE ${teamConds.join(' AND ')}`)
      .all(...teamParams) as Team[];

    const recommendedTeams: Array<{ team: Team; reason: string }> = [];
    const primaryTeamId = recommendedOfficers[0]?.officer.teamId;
    if (primaryTeamId) {
      const matchTeam = teams.find(t => t.id === primaryTeamId);
      if (matchTeam) {
        recommendedTeams.push({
          team: matchTeam,
          reason: `Includes top advisory officer ${recommendedOfficers[0].officer.name} (${matchTeam.name}).`
        });
      }
    }
    for (const t of teams) {
      if (recommendedTeams.length >= 2) break;
      if (!recommendedTeams.some(r => r.team.id === t.id)) {
        recommendedTeams.push({
          team: t,
          reason: t.cityId
            ? 'Jurisdiction-scoped response team'
            : 'District tactical response team eligible in scope'
        });
      }
    }

    return {
      incidentId,
      recommendedOfficers,
      recommendedTeams
    };
  }

  /**
   * Advisory-only multi-resource recommendations without fabricated distances, ETAs, or auto-dispatch.
   */
  getAdvisoryRecommendations(
    incidentId: string,
    scope: { districtId: string; cityId?: string | null; policeStationId?: string | null }
  ): { incidentId: string; advisoryOnly: true; items: ScopedResourceRecommendation[] } {
    const incident = db
      .prepare(
        `SELECT id, location_lat as lat, location_lng as lng, district_id as districtId,
                city_id as cityId, police_station_id as policeStationId, priority
         FROM incidents WHERE id = ?`
      )
      .get(incidentId) as
      | {
          id: string;
          lat: number | null;
          lng: number | null;
          districtId: string;
          cityId?: string | null;
          policeStationId?: string | null;
          priority: string;
        }
      | undefined;

    if (!incident) {
      return { incidentId, advisoryOnly: true, items: [] };
    }

    const items: ScopedResourceRecommendation[] = [];
    const hasCoords =
      incident.lat !== null && incident.lng !== null && Number.isFinite(incident.lat) && Number.isFinite(incident.lng);
    const effectiveCityId = scope.cityId || incident.cityId || null;

    // 1. Eligible active officers in scope
    const offConds = ["u.role = 'officer'", 'u.district_id = ?'];
    const offParams: any[] = [scope.districtId];
    if (scope.policeStationId) {
      offConds.push('u.police_station_id = ?');
      offParams.push(scope.policeStationId);
    } else if (effectiveCityId) {
      offConds.push('(u.city_id = ? OR ps.city_id = ?)');
      offParams.push(effectiveCityId, effectiveCityId);
    }

    const officerRows = db
      .prepare(
        `SELECT u.id, u.badge_number as badgeNumber, u.name, u.status, u.team_id as teamId,
                u.police_station_id as policeStationId, ps.name as policeStationName,
                u.last_heartbeat as lastHeartbeat,
                (SELECT COUNT(*) FROM dispatch_assignments da
                 WHERE da.assignee_id = u.id AND da.assignee_type = 'officer'
                   AND da.status IN ('pending', 'assigned', 'acknowledged', 'en_route', 'on_scene', 'assistance_provided')) as activeAssignments
         FROM users u
         LEFT JOIN police_stations ps ON u.police_station_id = ps.id
         WHERE ${offConds.join(' AND ')}`
      )
      .all(...offParams) as Array<{
      id: string;
      badgeNumber: string;
      name: string;
      status: string;
      teamId: string | null;
      policeStationId: string | null;
      policeStationName: string | null;
      lastHeartbeat: number | null;
      activeAssignments: number;
    }>;

    const officerScored: Array<{ item: ScopedResourceRecommendation; rank: number }> = [];
    for (const off of officerRows) {
      let availability: ScopedResourceRecommendation['availability'] = 'unknown';
      if (['Offline', 'Lost Connection', 'Emergency'].includes(off.status)) {
        availability = off.lastHeartbeat ? 'unavailable' : 'unknown';
      } else if (off.activeAssignments > 0 || ['Busy', 'Assigned'].includes(off.status)) {
        availability = 'busy';
      } else if (['Available', 'Patrolling'].includes(off.status)) {
        availability = 'available';
      }

      if (availability !== 'available' && availability !== 'busy') continue;

      const lastGps = db
        .prepare('SELECT latitude, longitude FROM gps_logs WHERE officer_id = ? ORDER BY timestamp DESC LIMIT 1')
        .get(off.id) as { latitude: number; longitude: number } | undefined;

      const dist =
        hasCoords && lastGps
          ? Math.round(calculateDistance(incident.lat!, incident.lng!, lastGps.latitude, lastGps.longitude) * 100) / 100
          : null;

      const reasons: string[] = [];
      reasons.push(availability === 'available' ? `Available (${off.status})` : `Busy (${off.activeAssignments} active)`);
      if (incident.policeStationId && off.policeStationId === incident.policeStationId) {
        reasons.push(`Same station (${off.policeStationName || off.policeStationId})`);
      }
      if (dist !== null) {
        reasons.push(`${dist} km from latest GPS fix`);
      }

      const rank =
        (availability === 'available' ? 0 : 1000) +
        (incident.policeStationId && off.policeStationId === incident.policeStationId ? 0 : 200) +
        (dist !== null ? dist : 150);

      officerScored.push({
        rank,
        item: {
          resourceType: 'officer',
          id: off.id,
          name: off.name,
          subtitle: `Badge ${off.badgeNumber}`,
          availability,
          activeAssignmentCount: off.activeAssignments,
          distanceKm: dist,
          hasVerifiedGps: dist !== null,
          policeStationId: off.policeStationId,
          policeStationName: off.policeStationName,
          teamId: off.teamId,
          reasons
        }
      });
    }
    officerScored.sort((a, b) => a.rank - b.rank);
    items.push(...officerScored.slice(0, 5).map(x => x.item));

    // 2. Active station in scope matching coordinates or incident station
    const stConds = ['district_id = ?', "status = 'active'"];
    const stParams: any[] = [scope.districtId];
    if (scope.policeStationId) {
      stConds.push('id = ?');
      stParams.push(scope.policeStationId);
    } else if (effectiveCityId) {
      stConds.push('city_id = ?');
      stParams.push(effectiveCityId);
    }
    const stations = db
      .prepare(`SELECT id, name, code, lat, lng, source FROM police_stations WHERE ${stConds.join(' AND ')} LIMIT 10`)
      .all(...stParams) as Array<{ id: string; name: string; code: string; lat: number; lng: number; source: string }>;

    for (const st of stations.slice(0, 2)) {
      const dist = hasCoords
        ? Math.round(calculateDistance(incident.lat!, incident.lng!, st.lat, st.lng) * 100) / 100
        : null;
      const reasons = [
        st.id === incident.policeStationId ? 'Matched incident station' : 'Active jurisdiction station',
        st.id === 'ps_kkd_aditya_hackathon' ? 'Campus test/hackathon workspace (non-statutory)' : `Source: ${st.source}`
      ];
      if (dist !== null) reasons.push(`${dist} km from station coordinates`);

      items.push({
        resourceType: 'station',
        id: st.id,
        name: st.name,
        subtitle: `Station ${st.code}`,
        availability: 'available',
        activeAssignmentCount: 0,
        distanceKm: dist,
        hasVerifiedGps: hasCoords,
        policeStationId: st.id,
        policeStationName: st.name,
        reasons
      });
    }

    return { incidentId, advisoryOnly: true, items };
  }

  async getRiskProfile(lat: number, lng: number): Promise<RiskProfile> {
    try {
      const incidents = db
        .prepare(
          `SELECT location_lat as lat, location_lng as lng, priority
           FROM incidents
           WHERE status != 'Closed' AND location_lat IS NOT NULL AND location_lng IS NOT NULL`
        )
        .all() as Array<{ lat: number; lng: number; priority: string }>;

      let incidentScore = 0;
      let nearCount = 0;
      const factors: string[] = [];

      for (const inc of incidents) {
        const dist = calculateDistance(lat, lng, inc.lat, inc.lng);
        if (dist <= 2.0) {
          nearCount++;
          if (inc.priority === 'P1') incidentScore += 40;
          else if (inc.priority === 'P2') incidentScore += 25;
          else incidentScore += 10;
        }
      }

      const score = Math.min(100, Math.max(5, incidentScore));
      let level: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' = 'LOW';

      if (score >= 80) {
        level = 'CRITICAL';
        factors.push(`${nearCount} active critical reports in 2km radius.`);
      } else if (score >= 50) {
        level = 'HIGH';
        factors.push(`${nearCount} active incidents in 2km radius.`);
      } else if (score >= 20) {
        level = 'MEDIUM';
        factors.push('Scattered operations ongoing nearby.');
      } else {
        level = 'LOW';
        factors.push('No critical incidents within 2km.');
      }

      return { level, score, factors };
    } catch (error) {
      console.error('Failed to compute risk profile:', error);
      return { level: 'LOW', score: 0, factors: ['Failed to compute telemetry risk'] };
    }
  }
}
