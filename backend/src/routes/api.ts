import express, { Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import db, { getActiveDistrictId, setActiveDistrictId } from '../config/db';
import {
  authenticateJWT,
  authenticateGatewayOnly,
  authenticateGatewayOrPermission,
  AuthenticatedRequest,
  requirePermission,
  requireRole
} from '../middleware/authMiddleware';
import {
  ALL_USER_ROLES,
  AuthoritativeScope,
  canAccessIncident,
  canManageTargetRole,
  hasPermission,
  isCityRole,
  resolveAuthoritativeScope,
  ScopeForbiddenError
} from '../auth/permissions';
import {
  AssignmentStatus,
  AssignmentType,
  DeliveryStatus,
  EscalationCategory,
  IncidentLifecycleState,
  IncidentUrgency,
  IncidentVerificationAction,
  UserRole
} from '../types';
import {
  INCIDENT_LIFECYCLE_TRANSITIONS,
  IncidentLifecycleError,
  IncidentService
} from '../services/incident/IncidentService';
import { EventService } from '../services/incident/EventService';
import {
  ASSIGNMENT_TRANSITIONS,
  AssignmentTransitionError,
  DispatchService
} from '../services/incident/DispatchService';
import { EscalationError, EscalationService } from '../services/incident/EscalationService';
import { AnalyticsService } from '../services/incident/AnalyticsService';
import { AfterActionPdfService } from '../services/incident/AfterActionPdfService';
import { HeartbeatService } from '../services/heartbeat/HeartbeatService';
import { DeviceService } from '../services/device/DeviceService';
import { HeuristicRecommendationService } from '../services/recommendations/HeuristicRecommendationService';
import { R2PriorityService } from '../services/recommendations/R2PriorityService';
import { AuditService } from '../services/audit/AuditService';
import { DistrictPortalError, DistrictPortalService } from '../services/district/DistrictPortalService';
import { StationPortalError, StationPortalService } from '../services/station/StationPortalService';
import { ReceiverTelemetryService } from '../services/receiver/ReceiverTelemetryService';
import { CloudSyncService } from '../services/sync/CloudSyncService';
import { SyncCoordinatorService } from '../services/sync/SyncCoordinatorService';
import { CityMapService, parseBboxParam } from '../services/city/CityMapService';
import { CityGisIntelligenceService } from '../services/city/CityGisIntelligenceService';
import { StationDirectoryService } from '../services/station/StationDirectoryService';
import os from 'os';

function getLocalLanIPs(): string[] {
  const ips: string[] = [];
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const net of interfaces[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

const router = express.Router();
const recommendationService = new HeuristicRecommendationService();

function resolveRequestScope(req: AuthenticatedRequest): AuthoritativeScope {
  if (!req.user) {
    throw new ScopeForbiddenError('Unauthorized: Human user context required.');
  }
  const reqDistrict =
    typeof req.query.districtId === 'string' && req.query.districtId.trim()
      ? req.query.districtId.trim()
      : typeof req.body?.districtId === 'string' && req.body.districtId.trim()
        ? req.body.districtId.trim()
        : undefined;
  const reqCity =
    typeof req.query.cityId === 'string' && req.query.cityId.trim()
      ? req.query.cityId.trim()
      : typeof req.body?.cityId === 'string' && req.body.cityId.trim()
        ? req.body.cityId.trim()
        : undefined;
  const reqStation =
    typeof req.query.policeStationId === 'string' && req.query.policeStationId.trim()
      ? req.query.policeStationId.trim()
      : typeof req.body?.policeStationId === 'string' && req.body.policeStationId.trim()
        ? req.body.policeStationId.trim()
        : undefined;

  return resolveAuthoritativeScope(req.user, {
    districtId: reqDistrict,
    cityId: reqCity,
    policeStationId: reqStation
  });
}

function handleApiError(res: Response, error: any, fallbackMessage: string, statusOnUnexpected = 500) {
  if (error instanceof ScopeForbiddenError) {
    return res.status(403).json({ error: error.message });
  }
  if (error instanceof AssignmentTransitionError) {
    return res.status(error.code).json({
      error: error.message,
      ...(error.conflict ? { conflict: true, currentAssignment: error.currentAssignment || null } : {})
    });
  }
  if (error instanceof EscalationError) {
    return res.status(error.code).json({
      error: error.message,
      ...(error.conflict ? { conflict: true, currentSettings: error.currentSettings || null } : {})
    });
  }
  if (
    error instanceof IncidentLifecycleError ||
    error instanceof DistrictPortalError ||
    error instanceof StationPortalError
  ) {
    return res.status(error.code).json({ error: error.message });
  }
  console.error(fallbackMessage, error);
  return res.status(statusOnUnexpected).json({ error: fallbackMessage });
}

function emitScopedEvent(
  socketManager: any,
  eventName: string,
  target: {
    districtId: string;
    cityId?: string | null;
    policeStationId?: string | null;
    assigneeId?: string | null;
    teamId?: string | null;
  },
  payload: unknown
): void {
  if (!socketManager) return;
  const io = socketManager.getIO();
  const districtId = target.districtId || getActiveDistrictId();
  const rooms: string[] = ['state_admins', `district:${districtId}:dispatchers`];
  if (target.cityId) rooms.push(`city:${target.cityId}`);
  if (target.policeStationId) rooms.push(`station:${target.policeStationId}`);
  if (target.teamId) rooms.push(`district:${districtId}:team:${target.teamId}`);
  if (target.assigneeId) rooms.push(`user:${target.assigneeId}`);
  io.to(rooms).emit(eventName, payload);
}

/**
 * Emits an incident update (and optional SOS / escalation alert) simultaneously
 * to State HQ, District Dispatchers, matched City/Jurisdiction, and matched Police Station.
 */
function broadcastIncidentToHierarchy(
  socketManager: any,
  incident: any,
  options?: { emitReceived?: boolean; emitEscalated?: boolean }
): void {
  if (!socketManager || !incident) return;
  const io = socketManager.getIO();
  const targetDistrictId = incident.districtId || getActiveDistrictId();
  const cityId = incident.cityId || null;
  const stationId = incident.policeStationId || null;

  const incPayload = {
    incidentId: incident.id,
    alertId: incident.id,
    districtId: targetDistrictId,
    cityId,
    cityName: incident.cityName || null,
    policeStationId: stationId,
    policeStationName: incident.policeStationName || null,
    assigneeId: incident.assigneeId || null,
    status: incident.status,
    verificationStatus: incident.verificationStatus,
    incident
  };

  const fullRooms: string[] = [
    `district:${targetDistrictId}:global`,
    `district:${targetDistrictId}:dispatchers`,
    'state_admins'
  ];
  if (cityId) fullRooms.push(`city:${cityId}`);
  if (stationId) fullRooms.push(`station:${stationId}`);

  if (options?.emitReceived) {
    io.to(fullRooms).emit('sos:received', incPayload);
  }

  if (options?.emitEscalated) {
    const escalatedRooms: string[] = ['state_admins', `district:${targetDistrictId}:dispatchers`];
    if (cityId) escalatedRooms.push(`city:${cityId}`);
    if (stationId) escalatedRooms.push(`station:${stationId}`);
    io.to(escalatedRooms).emit('sos:escalated', incPayload);
  }

  io.to(fullRooms).emit('incident:updated', incPayload);
}

async function requireOnlineStateLink(_req: AuthenticatedRequest, res: Response, next: express.NextFunction) {
  const reachable = await CloudSyncService.checkCloudReachable();
  if (!reachable) {
    return res.status(503).json({
      error: 'Online-Only Link Required: District-to-State connectivity and State Command HQ require active internet access.',
      onlineOnly: true,
      linkOnline: false
    });
  }
  next();
}

function generateSequentialOfficers(options: {
  districtId: string;
  count: number;
  prefix?: string;
  defaultPin?: string;
  cityId?: string | null;
  policeStationId?: string | null;
  actorId: string | null;
  ipAddress: string | null;
}) {
  const { districtId, count, prefix, defaultPin = 'police', cityId = null, policeStationId = null, actorId, ipAddress } = options;
  const district = db.prepare('SELECT id, code, name FROM districts WHERE id = ?').get(districtId) as
    | { id: string; code: string; name: string }
    | undefined;
  if (!district) {
    throw new Error('Target district not found.');
  }

  let teams = db.prepare('SELECT id, name FROM teams WHERE district_id = ?').all(districtId) as Array<{ id: string; name: string }>;
  if (teams.length === 0) {
    const defaultTeamId = `${districtId}_t1`;
    db.prepare('INSERT INTO teams (id, name, description, color, district_id) VALUES (?, ?, ?, ?, ?)').run(
      defaultTeamId,
      'Alpha Team',
      `${district.name} Frontline Rescue`,
      '#00E5FF',
      districtId
    );
    teams = [{ id: defaultTeamId, name: 'Alpha Team' }];
  }

  const basePrefix = prefix
    ? prefix.trim().toLowerCase()
    : districtId === 'd_eluru'
      ? 'p'
      : `${district.code.toLowerCase()}_p`;

  const existingBadges = new Set(
    (db.prepare('SELECT LOWER(badge_number) as b FROM users').all() as Array<{ b: string }>).map(r => r.b)
  );

  const pinHash = bcrypt.hashSync(defaultPin, 10);
  const now = Date.now();
  const created: Array<{
    id: string;
    badgeNumber: string;
    name: string;
    pin: string;
    role: 'officer';
    teamId: string;
    teamName: string;
    districtId: string;
  }> = [];

  const insertUser = db.prepare(`
    INSERT INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, city_id, police_station_id, last_heartbeat)
    VALUES (?, ?, ?, ?, 'officer', 'Offline', 100, ?, ?, ?, ?, ?)
  `);

  const tx = db.transaction(() => {
    let seq = 1;
    for (let i = 0; i < count; i++) {
      while (existingBadges.has(`${basePrefix}${seq}`.toLowerCase())) {
        seq++;
      }
      const badgeNumber = `${basePrefix}${seq}`;
      existingBadges.add(badgeNumber.toLowerCase());

      const id = `u_${crypto.randomUUID().slice(0, 8)}`;
      const team = teams[i % teams.length];
      const name = `${district.code} Officer ${seq}`;

      insertUser.run(id, badgeNumber, pinHash, name, team.id, districtId, cityId, policeStationId, now);
      created.push({
        id,
        badgeNumber,
        name,
        pin: defaultPin,
        role: 'officer',
        teamId: team.id,
        teamName: team.name,
        districtId
      });
      seq++;
    }
  });

  tx();
  AuditService.log(
    actorId,
    `Batch deployed ${created.length} officers (${created.map(c => c.badgeNumber).join(', ')}) in ${district.code}`,
    ipAddress,
    districtId
  );

  return created;
}

// =====================================================================
// DISTRICT-SCOPED OPERATIONAL ROUTES
// =====================================================================

// GET /api/officers (Strictly scoped to actor's district/city/station; telemetry stripped for non-telemetry roles)
router.get('/officers', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  try {
    const scope = resolveRequestScope(req);
    const canSeeTelemetry = hasPermission(req.user?.role, 'officers:view_telemetry');
    const conditions = ["u.role = 'officer'", 'u.district_id = ?'];
    const params: any[] = [scope.districtId];

    if (scope.policeStationId) {
      conditions.push('u.police_station_id = ?');
      params.push(scope.policeStationId);
    } else if (scope.cityId) {
      conditions.push('(u.city_id = ? OR ps.city_id = ?)');
      params.push(scope.cityId, scope.cityId);
    }

    if (!canSeeTelemetry) {
      const officers = db.prepare(`
        SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.status, u.battery,
               u.team_id as teamId, t.name as teamName, u.district_id as districtId,
               COALESCE(u.city_id, ps.city_id) as cityId, c.name as cityName,
               u.police_station_id as policeStationId, ps.name as policeStationName,
               u.last_heartbeat as lastHeartbeat
        FROM users u
        LEFT JOIN teams t ON u.team_id = t.id
        LEFT JOIN police_stations ps ON u.police_station_id = ps.id
        LEFT JOIN cities c ON COALESCE(u.city_id, ps.city_id) = c.id
        WHERE ${conditions.join(' AND ')}
      `).all(...params) as any[];

      return res.json(officers.map(off => ({ ...off, location: null })));
    }

    const officers = db.prepare(`
      WITH latest_gps AS (
        SELECT officer_id, latitude, longitude, heading, speed, accuracy,
               network_quality as networkQuality, timestamp,
               ROW_NUMBER() OVER (PARTITION BY officer_id ORDER BY timestamp DESC) as rn
        FROM gps_logs
        WHERE officer_id IN (SELECT id FROM users WHERE district_id = ? AND role = 'officer')
      )
      SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.status, u.battery,
             u.team_id as teamId, t.name as teamName, u.district_id as districtId,
             COALESCE(u.city_id, ps.city_id) as cityId, c.name as cityName,
             u.police_station_id as policeStationId, ps.name as policeStationName,
             u.last_heartbeat as lastHeartbeat,
             g.latitude as gpsLat, g.longitude as gpsLng, g.heading as gpsHeading,
             g.speed as gpsSpeed, g.accuracy as gpsAccuracy,
             g.networkQuality as gpsNetworkQuality, g.timestamp as gpsTimestamp
      FROM users u
      LEFT JOIN teams t ON u.team_id = t.id
      LEFT JOIN police_stations ps ON u.police_station_id = ps.id
      LEFT JOIN cities c ON COALESCE(u.city_id, ps.city_id) = c.id
      LEFT JOIN latest_gps g ON g.officer_id = u.id AND g.rn = 1
      WHERE ${conditions.join(' AND ')}
    `).all(scope.districtId, ...params) as any[];

    const officersWithLocation = officers.map(({ gpsLat, gpsLng, gpsHeading, gpsSpeed, gpsAccuracy, gpsNetworkQuality, gpsTimestamp, ...off }) => ({
      ...off,
      location:
        gpsLat != null && gpsLng != null
          ? {
              latitude: gpsLat,
              longitude: gpsLng,
              heading: gpsHeading ?? null,
              speed: gpsSpeed ?? null,
              accuracy: gpsAccuracy ?? null,
              networkQuality: gpsNetworkQuality ?? null,
              timestamp: gpsTimestamp
            }
          : null
    }));

    res.json(officersWithLocation);
  } catch (error) {
    return handleApiError(res, error, 'Database query failed.');
  }
});

// POST /api/officers (Add officer, station commander, or city personnel strictly within actor's role & organisational scope)
router.post('/officers', authenticateJWT, requirePermission('users:manage'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { badgeNumber, name, pin, teamId, role: reqRole } = req.body || {};
  if (!badgeNumber || !name) {
    return res.status(400).json({ error: 'Badge number and officer name are required.' });
  }

  try {
    const scope = resolveRequestScope(req);
    const requestedRole: UserRole =
      typeof reqRole === 'string' && ALL_USER_ROLES.includes(reqRole as UserRole)
        ? (reqRole as UserRole)
        : 'officer';

    if (!canManageTargetRole(req.user.role, requestedRole)) {
      return res.status(403).json({
        error: `Forbidden: Role "${req.user.role}" cannot provision accounts with role "${requestedRole}".`
      });
    }

    let policeStationId = scope.policeStationId || null;
    let cityId = scope.cityId || null;

    if (policeStationId && !cityId) {
      const st = db.prepare('SELECT city_id as cityId FROM police_stations WHERE id = ?').get(policeStationId) as
        | { cityId?: string | null }
        | undefined;
      cityId = st?.cityId ?? null;
    }

    if (isCityRole(requestedRole) && !cityId) {
      return res.status(400).json({ error: `Valid cityId belonging to district ${scope.districtId} is required for role "${requestedRole}".` });
    }
    if (requestedRole === 'station_commander' && !policeStationId) {
      return res.status(400).json({ error: `Valid policeStationId belonging to district ${scope.districtId} is required for station_commander.` });
    }
    if (teamId) {
      const teamRow = db.prepare('SELECT id, district_id as districtId, city_id as cityId FROM teams WHERE id = ?').get(teamId) as
        | { id: string; districtId: string; cityId?: string | null }
        | undefined;
      if (!teamRow || teamRow.districtId !== scope.districtId || (cityId && teamRow.cityId && teamRow.cityId !== cityId)) {
        return res.status(403).json({ error: 'Forbidden: Target team does not belong to your organisational scope.' });
      }
    }

    const cleanBadge = String(badgeNumber).trim();
    const effectivePin = String(pin || 'police').trim();
    const id = `u_${crypto.randomUUID().slice(0, 8)}`;
    const pinHash = bcrypt.hashSync(effectivePin, 10);

    db.prepare(`
      INSERT INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, city_id, police_station_id, last_heartbeat)
      VALUES (?, ?, ?, ?, ?, 'Offline', 100, ?, ?, ?, ?, ?)
    `).run(id, cleanBadge, pinHash, String(name).trim(), requestedRole, teamId || null, scope.districtId, cityId, policeStationId, Date.now());

    AuditService.log(
      req.user.id,
      `Added ${requestedRole} ${name} (${cleanBadge}) to district ${scope.districtId}${cityId ? ` city ${cityId}` : ''}${policeStationId ? ` station ${policeStationId}` : ''}`,
      req.ip || null,
      scope.districtId
    );

    CloudSyncService.syncNow(scope.districtId).catch(() => { });

    res.status(201).json({
      id,
      badgeNumber: cleanBadge,
      name: String(name).trim(),
      pin: effectivePin,
      role: requestedRole,
      teamId: teamId || null,
      districtId: scope.districtId,
      cityId,
      policeStationId,
      status: 'Offline'
    });
  } catch (error: any) {
    if (error?.message?.includes('UNIQUE')) {
      return res.status(409).json({ error: 'Badge number already exists.' });
    }
    return handleApiError(res, error, 'Failed to add operational user.');
  }
});

// POST /api/officers/batch (Generate N officer credentials strictly inside actor's district/city/station scope)
router.post('/officers/batch', authenticateJWT, requirePermission('users:manage'), (req: AuthenticatedRequest, res: Response) => {
  const count = Number(req.body?.count);
  const prefix = typeof req.body?.prefix === 'string' && req.body.prefix.trim() ? req.body.prefix.trim() : undefined;
  const defaultPin = typeof req.body?.defaultPin === 'string' && req.body.defaultPin.trim() ? req.body.defaultPin.trim() : 'police';

  if (!Number.isInteger(count) || count < 1 || count > 50) {
    return res.status(400).json({ error: 'Officer deployment count must be an integer between 1 and 50.' });
  }

  try {
    const scope = resolveRequestScope(req);
    let cityId = scope.cityId || null;
    if (scope.policeStationId && !cityId) {
      const st = db.prepare('SELECT city_id as cityId FROM police_stations WHERE id = ?').get(scope.policeStationId) as
        | { cityId?: string | null }
        | undefined;
      cityId = st?.cityId ?? null;
    }

    const created = generateSequentialOfficers({
      districtId: scope.districtId,
      count,
      prefix,
      defaultPin,
      cityId,
      policeStationId: scope.policeStationId || null,
      actorId: req.user?.id || null,
      ipAddress: req.ip || null
    });

    CloudSyncService.syncNow(scope.districtId).catch(() => { });

    res.status(201).json({ success: true, districtId: scope.districtId, cityId, policeStationId: scope.policeStationId, created });
  } catch (error: any) {
    return handleApiError(res, error, error?.message || 'Failed to batch deploy officers.');
  }
});

// GET /api/teams
router.get('/teams', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  try {
    const scope = resolveRequestScope(req);
    const teams = scope.cityId
      ? db
        .prepare(
          'SELECT id, name, description, color, district_id as districtId, city_id as cityId FROM teams WHERE district_id = ? AND (city_id = ? OR city_id IS NULL)'
        )
        .all(scope.districtId, scope.cityId)
      : db
        .prepare('SELECT id, name, description, color, district_id as districtId, city_id as cityId FROM teams WHERE district_id = ?')
        .all(scope.districtId);
    res.json(teams);
  } catch (error) {
    return handleApiError(res, error, 'Database query failed.');
  }
});

// GET /api/incidents (Strict hierarchical & assignment scoping per role)
router.get('/incidents', authenticateJWT, requirePermission('incidents:view'), (req: AuthenticatedRequest, res: Response) => {
  try {
    const scope = resolveRequestScope(req);
    if (req.query.enriched === 'true' && req.user?.role !== 'officer') {
      const stationFilter =
        scope.policeStationId
          ? scope.policeStationId
          : typeof req.query.policeStationId === 'string' && req.query.policeStationId.trim()
            ? req.query.policeStationId.trim()
            : undefined;
      const result = IncidentService.queryIncidents({
        districtId: scope.districtId,
        cityId: scope.cityId ?? undefined,
        policeStationId: scope.policeStationId ?? undefined,
        view: typeof req.query.view === 'string' ? (req.query.view as any) : 'active',
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        urgency: typeof req.query.urgency === 'string' ? req.query.urgency : undefined,
        lifecycleState: typeof req.query.lifecycleState === 'string' ? req.query.lifecycleState : undefined,
        verification: typeof req.query.verification === 'string' ? req.query.verification : undefined,
        stationFilterId: stationFilter,
        unmappedCityOnly: req.query.unmappedOnly === 'true' || req.query.cityFilterId === 'unmapped',
        assignmentStatus: typeof req.query.assignmentStatus === 'string' ? req.query.assignmentStatus : undefined,
        escalationStatus: typeof req.query.escalationStatus === 'string' ? req.query.escalationStatus : undefined,
        resolutionState: typeof req.query.resolutionState === 'string' ? req.query.resolutionState : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        fromTs: req.query.fromTs ? Number(req.query.fromTs) : undefined,
        toTs: req.query.toTs ? Number(req.query.toTs) : undefined,
        sort:
          req.query.sort === 'updated' || req.query.sort === 'urgency'
            ? req.query.sort
            : 'newest',
        page: req.query.page ? Number(req.query.page) : 1,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : 20
      });
      return res.json(result);
    }

    const incidents = IncidentService.getActiveIncidents(
      scope.districtId,
      scope.policeStationId || undefined,
      scope.cityId || undefined
    );

    if (req.user?.role === 'officer') {
      return res.json(incidents.filter(inc => canAccessIncident(req.user!, inc)));
    }
    res.json(incidents);
  } catch (error) {
    return handleApiError(res, error, 'Database query failed.');
  }
});

// GET /api/incidents/sos-queue (Gateway machine clients OR permissioned human roles strictly within organisational scope)
router.get('/incidents/sos-queue', authenticateGatewayOrPermission('incidents:view'), (req: AuthenticatedRequest, res: Response) => {
  try {
    let candidates;
    if (req.isGatewayClient) {
      const gwDistrict = typeof req.query.districtId === 'string' && req.query.districtId.trim() ? req.query.districtId.trim() : undefined;
      candidates = IncidentService.getActiveIncidents(gwDistrict);
    } else {
      const scope = resolveRequestScope(req);
      const scoped = IncidentService.getActiveIncidents(
        scope.districtId,
        scope.policeStationId || undefined,
        scope.cityId || undefined
      );
      candidates = req.user?.role === 'officer' ? scoped.filter(inc => canAccessIncident(req.user!, inc)) : scoped;
    }

    const sosOnly = candidates.filter(
      inc => inc.priority === 'P1' && (inc.id.startsWith('safewalk') || inc.title.toLowerCase().includes('safewalk'))
    );
    res.json(sosOnly.length > 0 ? sosOnly : candidates.filter(inc => inc.priority === 'P1'));
  } catch (error) {
    return handleApiError(res, error, 'Database query failed.');
  }
});

// POST /api/incidents
router.post('/incidents', authenticateJWT, requirePermission('incidents:create'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });

  const {
    id,
    idempotencyKey,
    incidentType,
    title,
    description,
    priority,
    lat,
    lng,
    peopleAffected,
    photoData,
    timestamp,
    relayedVia,
    sourceDeviceId
  } = req.body || {};
  const resolvedTitle = typeof title === 'string' && title.trim()
    ? title.trim()
    : typeof incidentType === 'string' && incidentType.trim()
      ? `${incidentType.trim()} Incident`
      : '';
  const resolvedPriority = ['P1', 'P2', 'P3', 'P4'].includes(priority)
    ? priority
    : typeof incidentType === 'string' && incidentType.trim()
      ? 'P2'
      : '';
  if (!resolvedTitle || !resolvedPriority) {
    return res.status(400).json({ error: 'Valid title and priority (P1-P4) are required.' });
  }

  try {
    const scope = resolveRequestScope(req);
    const useOfflineUpsert = Boolean(
      (typeof id === 'string' && id.trim()) ||
      (typeof idempotencyKey === 'string' && idempotencyKey.trim()) ||
      (typeof incidentType === 'string' && incidentType.trim()) ||
      peopleAffected !== undefined ||
      (typeof photoData === 'string' && photoData.trim())
    );

    if (useOfflineUpsert) {
      const { incident, created, deduplicated } = IncidentService.upsertOfflineIncident({
        id: typeof id === 'string' ? id : undefined,
        idempotencyKey: typeof idempotencyKey === 'string' ? idempotencyKey : undefined,
        incidentType: typeof incidentType === 'string' ? incidentType : undefined,
        title: resolvedTitle,
        description: typeof description === 'string' ? description : '',
        priority: resolvedPriority,
        lat: lat ?? null,
        lng: lng ?? null,
        peopleAffected: peopleAffected != null ? Number(peopleAffected) : 0,
        photoData: typeof photoData === 'string' ? photoData : null,
        reporterId: req.user.id,
        districtId: scope.districtId,
        timestamp: typeof timestamp === 'number' ? timestamp : undefined,
        relayedVia,
        sourceDeviceId: typeof sourceDeviceId === 'string' ? sourceDeviceId : null
      });
      const socketManager = req.app.get('socketManager');
      broadcastIncidentToHierarchy(socketManager, incident);
      return res.status(created ? 201 : 200).json({ ...incident, deduplicated });
    }

    const incident = IncidentService.createIncident(
      resolvedTitle,
      description || '',
      resolvedPriority,
      req.user.id,
      lat ?? null,
      lng ?? null,
      scope.districtId
    );

    const socketManager = req.app.get('socketManager');
    broadcastIncidentToHierarchy(socketManager, incident);

    res.status(201).json(incident);
  } catch (error) {
    return handleApiError(res, error, 'Failed to record incident.');
  }
});

// POST /api/incidents/sos-ping (SafeWalk Citizen direct HTTPS or Android SMS Gateway auto-relay)
router.post('/incidents/sos-ping', authenticateGatewayOrPermission('incidents:create'), (req: AuthenticatedRequest, res: Response) => {
  const body = req.body || {};

  let alertId = typeof body.alertId === 'string' ? body.alertId.trim() : '';
  let lat = typeof body.lat === 'number' ? body.lat : body.lat != null && body.lat !== '' ? Number(body.lat) : null;
  let lng = typeof body.lng === 'number' ? body.lng : body.lng != null && body.lng !== '' ? Number(body.lng) : null;
  let trigger = typeof body.trigger === 'string' && body.trigger.trim() ? body.trigger.trim() : 'manual';
  let userPhone = typeof body.userPhone === 'string' && body.userPhone.trim() ? body.userPhone.trim() : 'anonymous';
  const sender = typeof body.sender === 'string' && body.sender.trim() ? body.sender.trim() : undefined;
  let timestamp = typeof body.timestamp === 'number' ? body.timestamp : body.timestamp != null ? Number(body.timestamp) : undefined;
  const capturedAt = typeof body.capturedAt === 'number' ? body.capturedAt : body.capturedAt != null ? Number(body.capturedAt) : undefined;
  const rawMessage = typeof body.rawMessage === 'string' && body.rawMessage.trim() ? body.rawMessage.trim() : undefined;
  let mapsUrl = typeof body.mapsUrl === 'string' && body.mapsUrl.trim() ? body.mapsUrl.trim() : undefined;
  const locationDescription =
    typeof body.locationDescription === 'string' && body.locationDescription.trim()
      ? body.locationDescription.trim()
      : undefined;
  const idempotencyKey =
    typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim() ? body.idempotencyKey.trim() : undefined;
  let status: 'ping' | 'stop' = body.status === 'stop' ? 'stop' : 'ping';
  const districtId = typeof body.districtId === 'string' && body.districtId.trim() ? body.districtId.trim() : undefined;

  if (rawMessage) {
    if (rawMessage.startsWith('HERO-SOS|')) {
      const parts = rawMessage.split('|');
      if (parts.length >= 2 && parts[1].trim() && !alertId) {
        alertId = parts[1].trim();
      }
      if (parts.length === 7) {
        if (lat == null) lat = Number(parts[2]);
        if (lng == null) lng = Number(parts[3]);
        trigger = parts[4].trim() || trigger;
        userPhone = parts[5].trim() || userPhone;
        if (timestamp == null) timestamp = Number(parts[6]);
        status = 'ping';
      } else if (parts.length >= 4 && lat == null && lng == null) {
        const parsedLa = Number(parts[2]);
        const parsedLn = Number(parts[3]);
        if (Number.isFinite(parsedLa) && Number.isFinite(parsedLn)) {
          lat = parsedLa;
          lng = parsedLn;
        }
      }
    } else if (rawMessage.startsWith('HERO-STOP|')) {
      const parts = rawMessage.split('|');
      if (parts.length >= 2 && parts[1].trim()) {
        if (!alertId) alertId = parts[1].trim();
        if (parts.length >= 3 && timestamp == null) timestamp = Number(parts[2]);
        status = 'stop';
      }
    }

    if (!mapsUrl) {
      const urlMatch = rawMessage.match(/https?:\/\/(?:maps\.google\.com|www\.google\.com\/maps|maps\.app\.goo\.gl)\S+/i);
      if (urlMatch) mapsUrl = urlMatch[0];
    }
    if ((lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng))) {
      const coordMatch = rawMessage.match(/(-?\d{1,2}\.\d{3,7})\s*[,|]\s*(-?\d{1,3}\.\d{3,7})/);
      if (coordMatch) {
        lat = Number(coordMatch[1]);
        lng = Number(coordMatch[2]);
      }
    }
  }

  if (!alertId) {
    return res.status(400).json({ error: 'Valid alertId is required.' });
  }

  // Validate bounds only if coordinates are present; preserve GPS-less SOS alerts per resilience spec
  const hasAnyCoord = lat != null || lng != null;
  if (hasAnyCoord) {
    if (
      lat == null ||
      lng == null ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      lat = null;
      lng = null;
    }
  }

  try {
    let resolvedHumanDistrictId = districtId;
    if (!req.isGatewayClient && req.user) {
      const scope = resolveRequestScope(req);
      resolvedHumanDistrictId = scope.districtId;
    }

    const headerDeviceId =
      typeof req.headers['x-hero-device-id'] === 'string' && req.headers['x-hero-device-id'].trim()
        ? req.headers['x-hero-device-id'].trim()
        : undefined;
    const locationAccuracy =
      typeof body.locationAccuracy === 'number' && Number.isFinite(body.locationAccuracy)
        ? body.locationAccuracy
        : null;
    const locationStatus =
      typeof body.locationStatus === 'string' && body.locationStatus.trim()
        ? body.locationStatus.trim()
        : undefined;
    const sourceApp =
      typeof body.sourceApp === 'string' && body.sourceApp.trim() ? body.sourceApp.trim() : undefined;
    const transport =
      typeof body.transport === 'string' && body.transport.trim() ? body.transport.trim() : undefined;
    const citizenDeviceId =
      typeof body.citizenDeviceId === 'string' && body.citizenDeviceId.trim()
        ? body.citizenDeviceId.trim()
        : !transport || transport === 'https_direct'
          ? headerDeviceId
          : undefined;
    const receiverDeviceId =
      transport === 'native_sms' || rawMessage
        ? headerDeviceId
        : typeof body.receiverDeviceId === 'string' && body.receiverDeviceId.trim()
          ? body.receiverDeviceId.trim()
          : undefined;

    // Security safeguard: explicitly ignore client-supplied cityId / policeStationId; routing is server-authoritative.
    const result = IncidentService.upsertSafeWalkSosPing({
      alertId,
      lat,
      lng,
      trigger,
      userPhone,
      sender,
      rawMessage,
      mapsUrl,
      locationDescription,
      locationAccuracy,
      locationStatus,
      capturedAt,
      idempotencyKey,
      timestamp,
      status,
      districtId: resolvedHumanDistrictId,
      sourceApp,
      transport,
      citizenDeviceId,
      receiverDeviceId
    });

    if (result.conflict) {
      if (receiverDeviceId) {
        ReceiverTelemetryService.logDeliveryDiagnostic(
          receiverDeviceId,
          'warn',
          'intake_conflict',
          'Failed',
          result.conflictReason || `Conflict on alertId=${alertId}`,
          { alertId }
        );
      }
      return res.status(409).json({
        ok: false,
        acknowledged: false,
        conflict: true,
        error: result.conflictReason || 'Conflicting SOS payload rejected.',
        incidentId: result.incident.id,
        alertId: result.incident.id
      });
    }

    if (receiverDeviceId) {
      ReceiverTelemetryService.logDeliveryDiagnostic(
        receiverDeviceId,
        'info',
        'intake',
        'Acknowledged',
        `Backend accepted SOS alertId=${result.incident.id} (${result.deduplicated ? 'deduplicated' : result.created ? 'created' : 'updated'})`,
        {
          incidentId: result.incident.id,
          routingStatus: result.routingStatus || 'resolved',
          deduplicated: Boolean(result.deduplicated)
        }
      );
    }

    const targetDistrictId = result.incident.districtId || getActiveDistrictId();
    const socketManager = req.app.get('socketManager');
    if (socketManager && !result.deduplicated) {
      const io = socketManager.getIO();
      const incPayload = {
        incidentId: result.incident.id,
        alertId: result.incident.id,
        eventId: result.eventId || null,
        districtId: targetDistrictId,
        cityId: result.incident.cityId || null,
        cityName: result.incident.cityName || null,
        policeStationId: result.incident.policeStationId || null,
        policeStationName: result.incident.policeStationName || null,
        routingStatus: result.routingStatus || null,
        status: result.incident.status,
        incident: result.incident,
        isStop: result.isStop
      };

      const fullRooms: string[] = [
        `district:${targetDistrictId}:global`,
        `district:${targetDistrictId}:dispatchers`,
        'state_admins'
      ];
      if (result.incident.cityId) {
        fullRooms.push(`city:${result.incident.cityId}`);
      }
      if (result.incident.policeStationId) {
        fullRooms.push(`station:${result.incident.policeStationId}`);
      }

      if (result.eventId) {
        const evtRecord = EventService.getEventById(result.eventId);
        if (evtRecord) {
          const evtRooms: string[] = ['state_admins', `district:${targetDistrictId}:dispatchers`];
          if (result.incident.cityId) evtRooms.push(`city:${result.incident.cityId}`);
          io.to(evtRooms).emit('event:received', { event: evtRecord, incident: result.incident });
        }
      }

      if (result.created) {
        const sosPayload = {
          incidentId: result.incident.id,
          alertId: result.incident.id,
          eventId: result.eventId || null,
          districtId: targetDistrictId,
          cityId: result.incident.cityId || null,
          policeStationId: result.incident.policeStationId || null,
          officerId: result.incident.reporterId,
          officerName: `SafeWalk Citizen (${result.incident.reporterId})`,
          lat: result.incident.locationLat,
          lng: result.incident.locationLng,
          timestamp: result.incident.timestamp,
          incident: result.incident,
          source: 'safewalk'
        };
        io.to(fullRooms).emit('sos:received', sosPayload);
      }

      if (result.autoEscalated) {
        const escRooms: string[] = ['state_admins', `district:${targetDistrictId}:dispatchers`];
        if (result.incident.cityId) escRooms.push(`city:${result.incident.cityId}`);
        if (result.incident.policeStationId) escRooms.push(`station:${result.incident.policeStationId}`);
        io.to(escRooms).emit('sos:escalated', incPayload);
      }

      io.to(fullRooms).emit('incident:updated', incPayload);
    }

    res.status(result.created ? 201 : 200).json({
      ok: true,
      acknowledged: true,
      created: result.created,
      deduplicated: Boolean(result.deduplicated),
      incidentId: result.incident.id,
      alertId: result.incident.id,
      eventId: result.eventId || null,
      districtId: targetDistrictId,
      cityId: result.incident.cityId || null,
      routingStatus: result.routingStatus || null,
      receivedAt: result.receivedAt || Date.now(),
      isStop: result.isStop,
      autoEscalated: result.autoEscalated,
      incident: result.incident
    });
  } catch (error) {
    console.error('Error upserting SafeWalk SOS ping:', error);
    res.status(500).json({ error: 'Failed to ingest SafeWalk SOS ping.' });
  }
});

// POST /api/incidents/:id/verify-call (Receiver SMS Gateway 1-by-1 call verification & auto/manual escalation)
router.post('/incidents/:id/verify-call', authenticateGatewayOrPermission('incidents:verify'), (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { action, districtId, notes } = req.body || {};

  if (!['calling', 'safe', 'no_response', 'escalate'].includes(action)) {
    return res.status(400).json({ error: 'Valid action (calling | safe | no_response | escalate) is required.' });
  }

  try {
    let scopedDistrictId: string | undefined = typeof districtId === 'string' && districtId.trim() ? districtId.trim() : undefined;
    if (!req.isGatewayClient) {
      if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
      const existing = IncidentService.getIncidentById(id);
      if (!existing) return res.status(404).json({ error: 'Incident not found.' });
      if (!canAccessIncident(req.user, existing)) {
        return res.status(403).json({ error: 'Forbidden: Incident is outside your organisational scope.' });
      }
      const scope = resolveAuthoritativeScope(req.user, { districtId: scopedDistrictId });
      scopedDistrictId = scope.districtId;
    }

    const actorId = req.user?.id || 'gateway_receiver';
    const updated = IncidentService.recordVerificationAction(id, action, actorId, {
      districtId: scopedDistrictId,
      notes: typeof notes === 'string' ? notes : undefined
    });

    if (!updated) {
      return res.status(404).json({ error: 'Incident not found.' });
    }

    const socketManager = req.app.get('socketManager');
    broadcastIncidentToHierarchy(socketManager, updated, {
      emitEscalated: action === 'no_response' || action === 'escalate',
      emitReceived: action === 'no_response' || action === 'escalate'
    });

    res.json({ ok: true, incident: updated });
  } catch (error) {
    return handleApiError(res, error, 'Failed to record verification action.');
  }
});

// POST /api/incidents/:id/route-district (State Admin Main Command -> simultaneous District Command & matching Police Station routing)
router.post('/incidents/:id/route-district', authenticateJWT, requireRole('state_admin'), requireOnlineStateLink, (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { id } = req.params;
  const { districtId } = req.body || {};

  if (typeof districtId !== 'string' || !districtId.trim()) {
    return res.status(400).json({ error: 'Valid target districtId is required.' });
  }

  try {
    const updated = IncidentService.routeIncidentToDistrict(id, districtId.trim(), req.user.id);
    if (!updated) {
      return res.status(404).json({ error: 'Incident not found.' });
    }

    const socketManager = req.app.get('socketManager');
    broadcastIncidentToHierarchy(socketManager, updated, { emitReceived: true });

    res.json({ ok: true, incident: updated });
  } catch (error) {
    console.error('Error routing incident to district:', error);
    res.status(500).json({ error: 'Failed to route incident to district.' });
  }
});

// POST /api/incidents/:id/transfer-station (Transfer Incident & SOS Communication to a Police Station in scope)
router.post('/incidents/:id/transfer-station', authenticateJWT, requirePermission('stations:manage_resources'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { id } = req.params;
  const { policeStationId, note } = req.body || {};

  if (typeof policeStationId !== 'string' || !policeStationId.trim()) {
    return res.status(400).json({ error: 'Valid target policeStationId is required.' });
  }

  try {
    const existing = IncidentService.getIncidentById(id);
    if (!existing) return res.status(404).json({ error: 'Incident not found.' });
    if (!canAccessIncident(req.user, existing)) {
      return res.status(403).json({ error: 'Forbidden: Incident is outside your organisational scope.' });
    }

    const targetStation = db.prepare('SELECT id, name, district_id as districtId, city_id as cityId FROM police_stations WHERE id = ?').get(policeStationId.trim()) as
      | { id: string; name: string; districtId: string; cityId?: string | null }
      | undefined;
    if (!targetStation) return res.status(404).json({ error: 'Target police station not found.' });

    if (req.user.role !== 'state_admin' && targetStation.districtId !== req.user.districtId) {
      return res.status(403).json({ error: 'Forbidden: Cross-district station transfer denied.' });
    }
    if (isCityRole(req.user.role) && targetStation.cityId !== req.user.cityId) {
      return res.status(403).json({ error: 'Forbidden: Cross-jurisdiction station transfer denied.' });
    }
    if (req.user.role === 'station_commander' && targetStation.id !== req.user.policeStationId) {
      return res.status(403).json({ error: 'Forbidden: Station Commander cannot transfer incidents to another station.' });
    }

    const result = IncidentService.transferToPoliceStation(id, policeStationId.trim(), req.user.id, typeof note === 'string' ? note : undefined);
    if (!result) return res.status(404).json({ error: 'Transfer failed.' });

    const socketManager = req.app.get('socketManager');
    if (socketManager) {
      const io = socketManager.getIO();
      const incPayload = {
        incidentId: result.incident.id,
        districtId: result.station.districtId,
        cityId: result.station.cityId || null,
        policeStationId: result.station.id,
        policeStationName: result.station.name,
        status: result.incident.status,
        verificationStatus: result.incident.verificationStatus,
        incident: result.incident
      };
      const msgPayload = {
        ...result.transferMessage,
        senderName: req.user.name
      };
      const incRooms: string[] = [
        `station:${result.station.id}`,
        `district:${result.station.districtId}:global`,
        'state_admins'
      ];
      const msgRooms: string[] = [
        `station:${result.station.id}`,
        `district:${result.station.districtId}:dispatchers`
      ];
      if (result.station.cityId) {
        incRooms.push(`city:${result.station.cityId}`);
        msgRooms.push(`city:${result.station.cityId}`);
      }
      io.to(`station:${result.station.id}`).emit('sos:received', incPayload);
      io.to(incRooms).emit('incident:updated', incPayload);
      io.to(msgRooms).emit('message:receive', msgPayload);
    }

    res.json({ ok: true, ...result });
  } catch (error) {
    console.error('Error transferring incident to police station:', error);
    res.status(500).json({ error: 'Failed to transfer communication to police station.' });
  }
});

// POST /api/incidents/:id/officer-progress (Rescue/Police Officer status progression strictly on owned/assigned SOS)
router.post('/incidents/:id/officer-progress', authenticateJWT, requirePermission('incidents:update_progress'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { id } = req.params;
  const { stage, notes } = req.body || {};

  if (!['accepted', 'en_route', 'reached', 'rescued'].includes(stage)) {
    return res.status(400).json({ error: 'Valid stage (accepted | en_route | reached | rescued) is required.' });
  }

  try {
    const existing = IncidentService.getIncidentById(id);
    if (!existing) return res.status(404).json({ error: 'Incident not found.' });
    if (!canAccessIncident(req.user, existing)) {
      return res.status(403).json({ error: 'Forbidden: Incident is outside your organisational scope.' });
    }
    if (req.user.role === 'officer') {
      const assignedToUser = existing.assigneeId === req.user.id;
      const assignedToTeam = Boolean(existing.assignedTeamId && req.user.teamId && existing.assignedTeamId === req.user.teamId);
      if (!assignedToUser && !assignedToTeam) {
        return res.status(403).json({ error: 'Forbidden: Officer can only update missions assigned to them or their team.' });
      }
    }

    const updated = IncidentService.updateOfficerRescueProgress(
      id,
      req.user.id,
      stage,
      typeof notes === 'string' ? notes : undefined
    );

    const socketManager = req.app.get('socketManager');
    broadcastIncidentToHierarchy(socketManager, updated);

    res.json({ ok: true, incident: updated });
  } catch (error) {
    console.error('Error updating rescue progress:', error);
    res.status(500).json({ error: 'Failed to update rescue progress.' });
  }
});

// POST /api/incidents/receiver-sync (Batch sync full Receiver Phone SMS inbox & call verification state to Admin Panel)
router.post('/incidents/receiver-sync', authenticateGatewayOrPermission('incidents:verify'), (req: AuthenticatedRequest, res: Response) => {
  const rawAlerts = Array.isArray(req.body?.alerts) ? req.body.alerts : [];
  const socketManager = req.app.get('socketManager');
  const io = socketManager ? socketManager.getIO() : null;
  let syncedCount = 0;

  try {
    for (const item of rawAlerts) {
      const alertId = typeof item?.alertId === 'string' ? item.alertId.trim() : '';
      if (!alertId) continue;

      const userPhone = typeof item.userPhone === 'string' && item.userPhone.trim() ? item.userPhone.trim() : 'anonymous';
      const trigger = typeof item.trigger === 'string' && item.trigger.trim() ? item.trigger.trim() : 'manual';
      const crumbs = Array.isArray(item.breadcrumbs) ? item.breadcrumbs : [];

      let latestIncident = null;
      if (crumbs.length > 0) {
        for (const c of crumbs) {
          const isStop = Boolean(c?.isStop);
          const lat = typeof c?.lat === 'number' && Number.isFinite(c.lat) ? c.lat : null;
          const lng = typeof c?.lng === 'number' && Number.isFinite(c.lng) ? c.lng : null;
          const ts = typeof c?.timestamp === 'number' ? c.timestamp : Date.now();
          if (!isStop && (lat == null || lng == null)) continue;
          const up = IncidentService.upsertSafeWalkSosPing({
            alertId,
            lat,
            lng,
            trigger,
            userPhone,
            timestamp: ts,
            status: isStop ? 'stop' : 'ping'
          });
          latestIncident = up.incident;
        }
      } else if (typeof item.lat === 'number' && typeof item.lng === 'number') {
        const up = IncidentService.upsertSafeWalkSosPing({
          alertId,
          lat: item.lat,
          lng: item.lng,
          trigger,
          userPhone,
          timestamp: typeof item.lastUpdatedAt === 'number' ? item.lastUpdatedAt : Date.now(),
          status: item.isStop ? 'stop' : 'ping'
        });
        latestIncident = up.incident;
      }

      if (item.localStatus === 'safe') {
        latestIncident = IncidentService.recordVerificationAction(alertId, 'safe', 'gateway_receiver', {
          notes: 'Synced from Receiver Phone inbox'
        }) || latestIncident;
      } else if (item.localStatus === 'escalated_state') {
        latestIncident = IncidentService.recordVerificationAction(alertId, 'escalate', 'gateway_receiver', {
          notes: 'Synced escalation from Receiver Phone inbox'
        }) || latestIncident;
      }

      if (latestIncident && socketManager) {
        broadcastIncidentToHierarchy(socketManager, latestIncident);
      }
      syncedCount++;
    }

    res.json({ ok: true, syncedCount });
  } catch (error) {
    console.error('Error syncing receiver phone inbox:', error);
    res.status(500).json({ error: 'Failed to sync receiver inbox to admin panel.' });
  }
});

// POST /api/admin/share-sos (Single-button direct Receiver -> Admin Portal endpoint for non-responding SOS)
router.post('/admin/share-sos', authenticateGatewayOrPermission('incidents:verify'), (req: AuthenticatedRequest, res: Response) => {
  const body = req.body || {};
  const alertId = typeof body.alertId === 'string' ? body.alertId.trim() : '';
  if (!alertId) {
    return res.status(400).json({ error: 'Valid alertId is required.' });
  }

  let scopedDistrictId = typeof body.districtId === 'string' && body.districtId.trim() ? body.districtId.trim() : undefined;
  if (!req.isGatewayClient) {
    try {
      const scope = resolveRequestScope(req);
      scopedDistrictId = scope.districtId;
    } catch (error) {
      return handleApiError(res, error, 'Forbidden.');
    }
  }

  const userPhone = typeof body.userPhone === 'string' && body.userPhone.trim() ? body.userPhone.trim() : 'anonymous';
  const trigger = typeof body.trigger === 'string' && body.trigger.trim() ? body.trigger.trim() : 'manual';
  const lat = typeof body.lat === 'number' && Number.isFinite(body.lat) ? body.lat : null;
  const lng = typeof body.lng === 'number' && Number.isFinite(body.lng) ? body.lng : null;
  const crumbs = Array.isArray(body.breadcrumbs) ? body.breadcrumbs : [];

  try {
    for (const c of crumbs) {
      const cLat = typeof c?.lat === 'number' && Number.isFinite(c.lat) ? c.lat : null;
      const cLng = typeof c?.lng === 'number' && Number.isFinite(c.lng) ? c.lng : null;
      const ts = typeof c?.timestamp === 'number' ? c.timestamp : Date.now();
      if (!c?.isStop && (cLat == null || cLng == null)) continue;
      IncidentService.upsertSafeWalkSosPing({
        alertId,
        lat: cLat,
        lng: cLng,
        trigger,
        userPhone,
        timestamp: ts,
        status: c?.isStop ? 'stop' : 'ping'
      });
    }

    if (!IncidentService.getIncidentById(alertId)) {
      IncidentService.upsertSafeWalkSosPing({
        alertId,
        lat,
        lng,
        trigger,
        userPhone,
        timestamp: typeof body.timestamp === 'number' ? body.timestamp : Date.now(),
        status: 'ping'
      });
    }

    const updated = IncidentService.recordVerificationAction(
      alertId,
      'no_response',
      req.user?.id || 'gateway_receiver',
      {
        districtId: scopedDistrictId,
        notes: typeof body.notes === 'string' ? body.notes : 'Not responding — shared directly to Admin Portal'
      }
    );

    if (!updated) {
      return res.status(404).json({ error: 'Incident not found.' });
    }

    const socketManager = req.app.get('socketManager');
    broadcastIncidentToHierarchy(socketManager, updated, {
      emitReceived: true,
      emitEscalated: true
    });

    res.json({ ok: true, sharedToAdmin: true, incident: updated });
  } catch (error) {
    console.error('Error sharing SOS directly to Admin Portal:', error);
    res.status(500).json({ error: 'Failed to share SOS details to Admin Portal.' });
  }
});

// POST /api/incidents/:id/status
router.post('/incidents/:id/status', authenticateJWT, requirePermission('incidents:manage_status'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { id } = req.params;
  const { status, reason } = req.body;

  if (!['Open', 'Dispatched', 'Resolved', 'Closed'].includes(status)) {
    return res.status(400).json({ error: 'Invalid status value.' });
  }

  try {
    const existing = IncidentService.getIncidentById(id);
    if (!existing) return res.status(404).json({ error: 'Incident not found.' });
    if (!canAccessIncident(req.user, existing)) {
      return res.status(403).json({ error: 'Forbidden: Incident is outside your organisational scope.' });
    }

    const updated = IncidentService.updateStatus(
      id,
      status,
      req.user.id,
      typeof reason === 'string' ? reason : undefined
    );
    const socketManager = req.app.get('socketManager');
    broadcastIncidentToHierarchy(socketManager, updated || existing);
    res.json({ success: true, incident: updated });
  } catch (error) {
    console.error('Error updating incident status:', error);
    res.status(500).json({ error: 'Failed to update incident status.' });
  }
});

// GET /api/incidents/:id/recommendations
router.get('/incidents/:id/recommendations', authenticateJWT, requirePermission('incidents:dispatch'), async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { id } = req.params;
  try {
    const existing = IncidentService.getIncidentById(id);
    if (!existing) return res.status(404).json({ error: 'Incident not found.' });
    if (!canAccessIncident(req.user, existing)) {
      return res.status(403).json({ error: 'Forbidden: Incident is outside your organisational scope.' });
    }
    const scope = resolveRequestScope(req);
    if (req.query.advisory === 'true') {
      const advisory = recommendationService.getAdvisoryRecommendations(id, {
        districtId: scope.districtId,
        cityId: scope.cityId,
        policeStationId: scope.policeStationId
      });
      return res.json(advisory);
    }
    const recs = await recommendationService.getBackupRecommendations(id, {
      cityId: scope.cityId,
      policeStationId: scope.policeStationId
    });
    res.json(recs);
  } catch (error) {
    return handleApiError(res, error, 'Failed to compile dispatch recommendations.');
  }
});

// POST /api/incidents/:id/dispatch
router.post('/incidents/:id/dispatch', authenticateJWT, requirePermission('incidents:dispatch'), (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { assigneeId, teamId } = req.body;

  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  if (!assigneeId) return res.status(400).json({ error: 'Assignee officer ID is required.' });

  try {
    const existing = IncidentService.getIncidentById(id);
    if (!existing) return res.status(404).json({ error: 'Incident not found.' });
    if (!canAccessIncident(req.user, existing)) {
      return res.status(403).json({ error: 'Forbidden: Incident is outside your organisational scope.' });
    }

    const assignee = db
      .prepare('SELECT id, role, district_id as districtId, city_id as cityId, police_station_id as policeStationId FROM users WHERE id = ?')
      .get(assigneeId) as
      | { id: string; role: string; districtId: string; cityId?: string | null; policeStationId?: string | null }
      | undefined;
    if (!assignee) {
      return res.status(404).json({ error: 'Assignee user not found.' });
    }
    if (req.user.role !== 'state_admin' && assignee.districtId !== req.user.districtId) {
      return res.status(403).json({ error: 'Forbidden: Cannot dispatch an officer from another district.' });
    }
    if (isCityRole(req.user.role) && assignee.cityId !== req.user.cityId) {
      return res.status(403).json({ error: 'Forbidden: Cannot dispatch an officer from another city/jurisdiction.' });
    }
    if (req.user.role === 'station_commander' && assignee.policeStationId !== req.user.policeStationId) {
      return res.status(403).json({ error: 'Forbidden: Station Commander can only dispatch officers assigned to their station.' });
    }

    const updated = IncidentService.assignOfficer(
      id,
      assigneeId,
      req.user.id,
      typeof teamId === 'string' ? teamId : undefined
    );

    const socketManager = req.app.get('socketManager');
    if (socketManager) {
      const statusPayload = {
        userId: assigneeId,
        districtId: existing.districtId,
        cityId: existing.cityId || null,
        policeStationId: existing.policeStationId || null,
        status: 'Assigned',
        lastHeartbeat: Date.now()
      };
      const io = socketManager.getIO();
      io.to(`district:${existing.districtId}:dispatchers`).emit('officer:status_change', statusPayload);
      if (existing.cityId) io.to(`city:${existing.cityId}`).emit('officer:status_change', statusPayload);
      if (existing.policeStationId) io.to(`station:${existing.policeStationId}`).emit('officer:status_change', statusPayload);
      io.to('state_admins').emit('officer:status_change', statusPayload);

      broadcastIncidentToHierarchy(socketManager, updated || existing);
    }

    res.json({ success: true, message: 'Officer dispatched successfully.', incident: updated });
  } catch (error) {
    console.error('Error dispatching officer:', error);
    res.status(500).json({ error: 'Failed to complete officer dispatch.' });
  }
});

// POST /api/devices/sync
router.post('/devices/sync', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  const { deviceId, deviceName, batteryLevel, networkType, firmwareVersion, ipAddress, macAddress, status } = req.body;

  if (!deviceId || !deviceName || !networkType) {
    return res.status(400).json({ error: 'Device ID, device name, and network type are required.' });
  }

  try {
    DeviceService.registerOrSync({
      deviceId,
      officerId: req.user?.id || null,
      districtId: req.user?.districtId || getActiveDistrictId(),
      deviceName,
      batteryLevel: batteryLevel ?? 100,
      networkType,
      firmwareVersion: firmwareVersion || '1.0.0',
      ipAddress: ipAddress || null,
      macAddress: macAddress || null,
      status: status || 'Operational'
    } as any);
    res.json({ success: true, message: 'Device synced successfully.' });
  } catch (error) {
    console.error('Error syncing device:', error);
    res.status(500).json({ error: 'Failed to store device registry.' });
  }
});

// GET /api/devices
router.get('/devices', authenticateJWT, requirePermission('officers:view_telemetry'), (req: AuthenticatedRequest, res: Response) => {
  try {
    const scope = resolveRequestScope(req);
    const conditions = ['d.district_id = ?'];
    const params: any[] = [scope.districtId];
    if (scope.policeStationId) {
      conditions.push('u.police_station_id = ?');
      params.push(scope.policeStationId);
    } else if (scope.cityId) {
      conditions.push('(u.city_id = ? OR ps.city_id = ?)');
      params.push(scope.cityId, scope.cityId);
    }
    const devices = db.prepare(`
      SELECT d.device_id as deviceId, d.officer_id as officerId, d.district_id as districtId,
             d.device_name as deviceName, d.battery_level as batteryLevel, d.network_type as networkType,
             d.firmware_version as firmwareVersion, d.ip_address as ipAddress, d.mac_address as macAddress,
             d.last_sync as lastSync, d.status
      FROM devices d
      LEFT JOIN users u ON d.officer_id = u.id
      LEFT JOIN police_stations ps ON u.police_station_id = ps.id
      WHERE ${conditions.join(' AND ')}
    `).all(...params);
    res.json(devices);
  } catch (error) {
    return handleApiError(res, error, 'Failed to retrieve device registries.');
  }
});

// GET /api/audit-logs (State Admin statewide/filtered, Dispatcher district, City Commander assigned city)
router.get('/audit-logs', authenticateJWT, requirePermission('audit:view'), (req: AuthenticatedRequest, res: Response) => {
  try {
    const scope = resolveRequestScope(req);
    if (scope.cityId) {
      const logs = db.prepare(`
        SELECT a.id, a.user_id as userId, a.district_id as districtId, a.action, a.ip_address as ipAddress, a.timestamp
        FROM audit_logs a
        LEFT JOIN users u ON a.user_id = u.id
        LEFT JOIN police_stations ps ON u.police_station_id = ps.id
        WHERE a.district_id = ?
          AND (u.city_id = ? OR ps.city_id = ?)
        ORDER BY a.timestamp DESC
        LIMIT 50
      `).all(scope.districtId, scope.cityId, scope.cityId);
      return res.json(logs);
    }
    const logs = AuditService.getRecentLogs(50, scope.districtId);
    res.json(logs);
  } catch (error) {
    return handleApiError(res, error, 'Failed to query database logs.');
  }
});

// GET /api/messages
router.get('/messages', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });

  try {
    const scope = resolveRequestScope(req);
    let messages: any[];

    if (req.user.role === 'station_commander') {
      const mySt = scope.policeStationId || '';
      messages = db.prepare(`
        SELECT m.id, m.sender_id as senderId, u.name as senderName,
               m.recipient_id as recipientId, m.team_id as teamId,
               m.district_id as districtId, m.city_id as cityId, m.police_station_id as policeStationId,
               ps.name as policeStationName, m.body, m.priority, m.timestamp, m.is_broadcast as isBroadcast,
               COALESCE(m.delivery_status, 'delivered') as deliveryStatus,
               m.delivered_at as deliveredAt, m.read_at as readAt, m.read_by as readBy
        FROM messages m
        LEFT JOIN users u ON m.sender_id = u.id
        LEFT JOIN police_stations ps ON m.police_station_id = ps.id
        WHERE m.district_id = ?
          AND (m.police_station_id = ? OR m.sender_id = ? OR m.recipient_id = ?
               OR (m.is_broadcast = 1 AND m.police_station_id IS NULL AND (m.city_id IS NULL OR m.city_id = ?)))
        ORDER BY m.timestamp ASC
      `).all(scope.districtId, mySt, req.user.id, req.user.id, scope.cityId || '') as any[];
    } else if (isCityRole(req.user.role)) {
      const myCity = scope.cityId || '';
      const stationFilter = scope.policeStationId;
      messages = (stationFilter
        ? db.prepare(`
            SELECT m.id, m.sender_id as senderId, u.name as senderName,
                   m.recipient_id as recipientId, m.team_id as teamId,
                   m.district_id as districtId, m.city_id as cityId, m.police_station_id as policeStationId,
                   ps.name as policeStationName, m.body, m.priority, m.timestamp, m.is_broadcast as isBroadcast,
                   COALESCE(m.delivery_status, 'delivered') as deliveryStatus,
                   m.delivered_at as deliveredAt, m.read_at as readAt, m.read_by as readBy
            FROM messages m
            LEFT JOIN users u ON m.sender_id = u.id
            LEFT JOIN police_stations ps ON m.police_station_id = ps.id
            WHERE m.district_id = ? AND m.police_station_id = ?
            ORDER BY m.timestamp ASC
          `).all(scope.districtId, stationFilter)
        : db.prepare(`
            SELECT m.id, m.sender_id as senderId, u.name as senderName,
                   m.recipient_id as recipientId, m.team_id as teamId,
                   m.district_id as districtId, m.city_id as cityId, m.police_station_id as policeStationId,
                   ps.name as policeStationName, m.body, m.priority, m.timestamp, m.is_broadcast as isBroadcast,
                   COALESCE(m.delivery_status, 'delivered') as deliveryStatus,
                   m.delivered_at as deliveredAt, m.read_at as readAt, m.read_by as readBy
            FROM messages m
            LEFT JOIN users u ON m.sender_id = u.id
            LEFT JOIN police_stations ps ON m.police_station_id = ps.id
            WHERE m.district_id = ?
              AND (m.city_id = ? OR ps.city_id = ? OR m.sender_id = ? OR m.recipient_id = ?
                   OR (m.is_broadcast = 1 AND m.city_id IS NULL AND m.police_station_id IS NULL))
            ORDER BY m.timestamp ASC
          `).all(scope.districtId, myCity, myCity, req.user.id, req.user.id)) as any[];
    } else if (req.user.role === 'dispatcher' || req.user.role === 'state_admin') {
      const conditions = ['m.district_id = ?'];
      const params: any[] = [scope.districtId];
      if (scope.policeStationId) {
        conditions.push('(m.police_station_id = ? OR m.is_broadcast = 1)');
        params.push(scope.policeStationId);
      } else if (scope.cityId) {
        conditions.push('(m.city_id = ? OR ps.city_id = ? OR (m.is_broadcast = 1 AND m.city_id IS NULL))');
        params.push(scope.cityId, scope.cityId);
      }
      messages = db.prepare(`
        SELECT m.id, m.sender_id as senderId, u.name as senderName,
               m.recipient_id as recipientId, m.team_id as teamId,
               m.district_id as districtId, m.city_id as cityId, m.police_station_id as policeStationId,
               ps.name as policeStationName, m.body, m.priority, m.timestamp, m.is_broadcast as isBroadcast,
               COALESCE(m.delivery_status, 'delivered') as deliveryStatus,
               m.delivered_at as deliveredAt, m.read_at as readAt, m.read_by as readBy
        FROM messages m
        LEFT JOIN users u ON m.sender_id = u.id
        LEFT JOIN police_stations ps ON m.police_station_id = ps.id
        WHERE ${conditions.join(' AND ')}
        ORDER BY m.timestamp ASC
      `).all(...params) as any[];
    } else {
      messages = db.prepare(`
        SELECT m.id, m.sender_id as senderId, u.name as senderName,
               m.recipient_id as recipientId, m.team_id as teamId,
               m.district_id as districtId, m.city_id as cityId, m.police_station_id as policeStationId,
               ps.name as policeStationName, m.body, m.priority, m.timestamp, m.is_broadcast as isBroadcast,
               COALESCE(m.delivery_status, 'delivered') as deliveryStatus,
               m.delivered_at as deliveredAt, m.read_at as readAt, m.read_by as readBy
        FROM messages m
        LEFT JOIN users u ON m.sender_id = u.id
        LEFT JOIN police_stations ps ON m.police_station_id = ps.id
        WHERE m.district_id = ?
          AND (m.sender_id = ? OR m.recipient_id = ?
               OR (m.team_id IS NOT NULL AND m.team_id = ?)
               OR (m.police_station_id IS NOT NULL AND m.police_station_id = ?)
               OR (m.is_broadcast = 1 AND m.city_id IS NULL AND m.police_station_id IS NULL))
        ORDER BY m.timestamp ASC
      `).all(scope.districtId, req.user.id, req.user.id, req.user.teamId || '', req.user.policeStationId || '') as any[];
    }

    res.json(
      messages.map(m => ({
        ...m,
        isBroadcast: m.isBroadcast === 1,
        syncStatus: m.deliveryStatus === 'read' ? 'read' : 'delivered'
      }))
    );
  } catch (error) {
    return handleApiError(res, error, 'Failed to retrieve messages.');
  }
});

// POST /api/messages (Send message/communication directly within permitted District / City / Station scope)
router.post('/messages', authenticateJWT, requirePermission('messages:send'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { body, policeStationId, cityId: reqCityId, recipientId, teamId, isBroadcast, priority } = req.body || {};

  if (typeof body !== 'string' || !body.trim()) {
    return res.status(400).json({ error: 'Message body is required.' });
  }

  try {
    const scope = resolveRequestScope(req);
    const id = crypto.randomUUID();
    const timestamp = Date.now();
    const targetStationId =
      (typeof policeStationId === 'string' && policeStationId.trim() ? policeStationId.trim() : null) ||
      (req.user.role === 'station_commander' ? scope.policeStationId : null);

    let resolvedRecipientId: string | null = typeof recipientId === 'string' && recipientId.trim() ? recipientId.trim() : null;
    if (resolvedRecipientId === 'hq') {
      const disp = db.prepare("SELECT id FROM users WHERE role = 'dispatcher' AND district_id = ? LIMIT 1").get(scope.districtId) as
        | { id: string }
        | undefined;
      resolvedRecipientId = disp?.id || null;
    } else if (resolvedRecipientId) {
      const recUser = db
        .prepare('SELECT id, district_id as districtId, city_id as cityId FROM users WHERE id = ?')
        .get(resolvedRecipientId) as { id: string; districtId: string; cityId?: string | null } | undefined;
      if (!recUser || (req.user.role !== 'state_admin' && recUser.districtId !== scope.districtId)) {
        return res.status(403).json({ error: 'Forbidden: Recipient is outside your district scope.' });
      }
    }

    const stRow = targetStationId
      ? (db.prepare('SELECT id, name, district_id as districtId, city_id as cityId FROM police_stations WHERE id = ?').get(targetStationId) as
        | { id: string; name: string; districtId: string; cityId?: string | null }
        | undefined)
      : undefined;

    if (targetStationId && (!stRow || stRow.districtId !== scope.districtId)) {
      return res.status(403).json({ error: 'Forbidden: Target station does not belong to your district.' });
    }
    if (stRow && isCityRole(req.user.role) && stRow.cityId !== scope.cityId) {
      return res.status(403).json({ error: 'Forbidden: Target station belongs to another city/jurisdiction.' });
    }
    if (stRow && req.user.role === 'station_commander' && stRow.id !== req.user.policeStationId) {
      return res.status(403).json({ error: 'Forbidden: Station Commander cannot post into another station channel.' });
    }

    const targetCityId =
      stRow?.cityId ||
      scope.cityId ||
      (typeof reqCityId === 'string' && reqCityId.trim() ? reqCityId.trim() : null);

    const prio = Number.isFinite(Number(priority)) ? Number(priority) : targetStationId ? 2 : 5;
    const broadcastFlag = Boolean(isBroadcast);

    db.prepare(`
      INSERT INTO messages (id, sender_id, recipient_id, team_id, district_id, city_id, police_station_id, body, priority, timestamp, is_broadcast, delivery_status, delivered_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'delivered', ?)
    `).run(id, req.user.id, resolvedRecipientId, teamId || null, scope.districtId, targetCityId, targetStationId, body.trim(), prio, timestamp, broadcastFlag ? 1 : 0, timestamp);

    const created = {
      id,
      senderId: req.user.id,
      senderName: req.user.name,
      recipientId: resolvedRecipientId,
      teamId: teamId || null,
      districtId: scope.districtId,
      cityId: targetCityId,
      policeStationId: targetStationId,
      policeStationName: stRow?.name || null,
      body: body.trim(),
      priority: prio,
      timestamp,
      isBroadcast: broadcastFlag,
      deliveryStatus: 'delivered' as const,
      deliveredAt: timestamp,
      readAt: null,
      readBy: null,
      syncStatus: 'delivered' as const
    };

    CloudSyncService.enqueue('message', id, scope.districtId, created);

    const socketManager = req.app.get('socketManager');
    if (socketManager) {
      const io = socketManager.getIO();
      if (broadcastFlag) {
        if (targetCityId && isCityRole(req.user.role)) {
          io.to(`city:${targetCityId}`).emit('message:receive', created);
        } else {
          io.to(`district:${scope.districtId}:global`).emit('message:receive', created);
          if (targetCityId) io.to(`city:${targetCityId}`).emit('message:receive', created);
        }

        // Seed per-device delivered receipts for scoped officers currently connected over Socket.IO
        const offConds = ["role = 'officer'", 'COALESCE(account_active, 1) = 1', 'district_id = ?'];
        const offParams: any[] = [scope.districtId];
        if (targetStationId) {
          offConds.push('police_station_id = ?');
          offParams.push(targetStationId);
        } else if (targetCityId) {
          offConds.push('(city_id = ? OR police_station_id IN (SELECT id FROM police_stations WHERE city_id = ?))');
          offParams.push(targetCityId, targetCityId);
        }
        const scopedOfficers = db
          .prepare(`SELECT id FROM users WHERE ${offConds.join(' AND ')}`)
          .all(...offParams) as Array<{ id: string }>;
        const upsertReceipt = db.prepare(`
          INSERT INTO message_receipts (message_id, user_id, status, delivered_at, read_at)
          VALUES (?, ?, 'delivered', ?, NULL)
          ON CONFLICT(message_id, user_id) DO NOTHING
        `);
        for (const off of scopedOfficers) {
          const room = io.sockets.adapter.rooms.get(`user:${off.id}`);
          if (room && room.size > 0) {
            upsertReceipt.run(id, off.id, timestamp);
          }
        }
        AuditService.log(
          req.user.id,
          `Broadcast alert sent (${targetStationId ? `station=${targetStationId}` : targetCityId ? `city=${targetCityId}` : `district=${scope.districtId}`}, recipients=${scopedOfficers.length}, msgId=${id})`,
          req.ip || null,
          scope.districtId
        );
      } else {
        if (targetStationId) io.to(`station:${targetStationId}`).emit('message:receive', created);
        if (targetCityId) io.to(`city:${targetCityId}`).emit('message:receive', created);
      }
      io.to(`district:${scope.districtId}:dispatchers`).emit('message:receive', created);
    }

    res.status(201).json(created);
  } catch (error) {
    return handleApiError(res, error, 'Failed to deliver message.');
  }
});

// POST /api/messages/read — Persist read receipts and notify senders in real time
router.post('/messages/read', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const rawIds = Array.isArray(req.body?.messageIds)
    ? req.body.messageIds
    : typeof req.body?.id === 'string'
      ? [req.body.id]
      : [];
  const messageIds = Array.from(
    new Set(rawIds.map((v: unknown) => (typeof v === 'string' ? v.trim() : '')).filter(Boolean))
  ).slice(0, 100);

  if (messageIds.length === 0) {
    return res.json({ success: true, updated: [] });
  }

  try {
    const scope = resolveRequestScope(req);
    const now = Date.now();
    const socketManager = req.app.get('socketManager');
    const io = socketManager ? socketManager.getIO() : null;
    const updated: Array<{ id: string; deliveryStatus: 'read'; deliveredAt: number; readAt: number; readBy: string }> = [];

    for (const msgId of messageIds) {
      const row = db
        .prepare(
          `SELECT id, sender_id as senderId, district_id as districtId, delivered_at as deliveredAt, read_at as readAt, read_by as readBy
           FROM messages WHERE id = ?`
        )
        .get(msgId) as
        | { id: string; senderId: string; districtId: string; deliveredAt: number | null; readAt: number | null; readBy: string | null }
        | undefined;

      if (!row || row.senderId === req.user.id) continue;
      if (req.user.role !== 'state_admin' && row.districtId !== scope.districtId) continue;

      const deliveredAt = row.deliveredAt || now;
      const readAt = row.readAt || now;
      const readBy = row.readBy || req.user.id;

      db.prepare(`
        UPDATE messages
        SET delivery_status = 'read',
            delivered_at = COALESCE(delivered_at, ?),
            read_at = COALESCE(read_at, ?),
            read_by = COALESCE(read_by, ?)
        WHERE id = ?
      `).run(deliveredAt, readAt, readBy, row.id);

      db.prepare(`
        INSERT INTO message_receipts (message_id, user_id, status, delivered_at, read_at)
        VALUES (?, ?, 'read', ?, ?)
        ON CONFLICT(message_id, user_id) DO UPDATE SET
          status = 'read',
          delivered_at = COALESCE(message_receipts.delivered_at, excluded.delivered_at),
          read_at = COALESCE(message_receipts.read_at, excluded.read_at)
      `).run(row.id, req.user.id, deliveredAt, readAt);

      const receiptPayload = {
        id: row.id,
        deliveryStatus: 'read' as const,
        deliveredAt,
        readAt,
        readBy
      };
      updated.push(receiptPayload);

      if (io) {
        io.to(`user:${row.senderId}`).emit('message:receipt', receiptPayload);
        io.to(`district:${row.districtId}:dispatchers`).emit('message:receipt', receiptPayload);
      }
    }

    res.json({ success: true, updated });
  } catch (error) {
    return handleApiError(res, error, 'Failed to record message read receipts.');
  }
});

// POST /api/sync/messages — Batch sync offline & peer-relayed messages and receipts by ID
router.post('/sync/messages', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const rawMessages = Array.isArray(req.body?.messages) ? req.body.messages : [];
  const rawReceipts = Array.isArray(req.body?.receipts) ? req.body.receipts : [];

  try {
    const scope = resolveRequestScope(req);
    const socketManager = req.app.get('socketManager');
    const io = socketManager ? socketManager.getIO() : null;
    const now = Date.now();
    const syncedMessageIds: string[] = [];
    const syncedReceipts: Array<{ id: string; deliveryStatus: 'delivered' | 'read'; deliveredAt: number; readAt?: number | null; readBy?: string | null }> = [];

    for (const m of rawMessages.slice(0, 100)) {
      const id = typeof m?.id === 'string' ? m.id.trim() : '';
      const bodyText = typeof m?.body === 'string' ? m.body.trim() : '';
      if (!id || !bodyText) continue;

      const senderId = typeof m.senderId === 'string' && m.senderId.trim() ? m.senderId.trim() : req.user.id;
      const senderUser = db.prepare('SELECT id, district_id as districtId, name FROM users WHERE id = ?').get(senderId) as
        | { id: string; districtId: string; name: string }
        | undefined;
      if (!senderUser || (req.user.role !== 'state_admin' && senderUser.districtId !== scope.districtId)) continue;

      const ts = typeof m.timestamp === 'number' && Number.isFinite(m.timestamp) ? m.timestamp : now;
      const deliveredAt = typeof m.deliveredAt === 'number' && Number.isFinite(m.deliveredAt) ? m.deliveredAt : now;
      const readAt = typeof m.readAt === 'number' && Number.isFinite(m.readAt) ? m.readAt : null;
      const readBy = typeof m.readBy === 'string' && m.readBy.trim() ? m.readBy.trim() : null;
      const deliveryStatus = readAt ? 'read' : 'delivered';

      const existing = db.prepare('SELECT id FROM messages WHERE id = ?').get(id) as { id: string } | undefined;
      if (!existing) {
        db.prepare(`
          INSERT OR IGNORE INTO messages (
            id, sender_id, recipient_id, team_id, district_id, city_id, police_station_id,
            body, priority, timestamp, is_broadcast, delivery_status, delivered_at, read_at, read_by
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          id,
          senderId,
          m.recipientId || null,
          m.teamId || null,
          scope.districtId,
          m.cityId || scope.cityId || null,
          m.policeStationId || scope.policeStationId || null,
          bodyText,
          Number.isFinite(Number(m.priority)) ? Number(m.priority) : 5,
          ts,
          m.isBroadcast ? 1 : 0,
          deliveryStatus,
          deliveredAt,
          readAt,
          readBy
        );

        const payload = {
          id,
          senderId,
          senderName: senderUser.name,
          recipientId: m.recipientId || null,
          teamId: m.teamId || null,
          districtId: scope.districtId,
          cityId: m.cityId || scope.cityId || null,
          policeStationId: m.policeStationId || scope.policeStationId || null,
          body: bodyText,
          priority: Number.isFinite(Number(m.priority)) ? Number(m.priority) : 5,
          timestamp: ts,
          isBroadcast: Boolean(m.isBroadcast),
          deliveryStatus,
          deliveredAt,
          readAt,
          readBy,
          syncStatus: deliveryStatus
        };
        CloudSyncService.enqueue('message', id, scope.districtId, payload);
        if (io) {
          io.to(`district:${scope.districtId}:global`).emit('message:receive', payload);
          io.to(`district:${scope.districtId}:dispatchers`).emit('message:receive', payload);
        }
      }
      syncedMessageIds.push(id);
    }

    for (const r of rawReceipts.slice(0, 150)) {
      const msgId = typeof r?.id === 'string' ? r.id.trim() : '';
      if (!msgId) continue;
      const row = db
        .prepare('SELECT id, sender_id as senderId, district_id as districtId, delivered_at as deliveredAt, read_at as readAt, read_by as readBy FROM messages WHERE id = ?')
        .get(msgId) as
        | { id: string; senderId: string; districtId: string; deliveredAt: number | null; readAt: number | null; readBy: string | null }
        | undefined;
      if (!row || (req.user.role !== 'state_admin' && row.districtId !== scope.districtId)) continue;

      const isRead = r.deliveryStatus === 'read' || Boolean(r.readAt);
      const deliveredAt = row.deliveredAt || (typeof r.deliveredAt === 'number' ? r.deliveredAt : now);
      const readAt = isRead ? (row.readAt || (typeof r.readAt === 'number' ? r.readAt : now)) : row.readAt;
      const readBy = isRead ? (row.readBy || (typeof r.readBy === 'string' && r.readBy.trim() ? r.readBy.trim() : req.user.id)) : row.readBy;
      const nextStatus: 'delivered' | 'read' = readAt ? 'read' : 'delivered';

      db.prepare(`
        UPDATE messages
        SET delivery_status = CASE WHEN ? = 'read' OR delivery_status = 'read' THEN 'read' ELSE 'delivered' END,
            delivered_at = COALESCE(delivered_at, ?),
            read_at = COALESCE(read_at, ?),
            read_by = COALESCE(read_by, ?)
        WHERE id = ?
      `).run(nextStatus, deliveredAt, readAt, readBy, row.id);

      const receiptPayload = {
        id: row.id,
        deliveryStatus: nextStatus,
        deliveredAt,
        readAt,
        readBy
      };
      syncedReceipts.push(receiptPayload);
      if (io) {
        io.to(`user:${row.senderId}`).emit('message:receipt', receiptPayload);
      }
    }

    res.json({ success: true, syncedMessageIds, syncedReceipts });
  } catch (error) {
    return handleApiError(res, error, 'Failed to sync offline messages.');
  }
});

// POST /api/officers/:id/resolve-sos
router.post('/officers/:id/resolve-sos', authenticateJWT, requirePermission('incidents:manage_status'), (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });

  try {
    const officer = db
      .prepare('SELECT id, district_id as districtId, city_id as cityId, police_station_id as policeStationId FROM users WHERE id = ?')
      .get(id) as
      | { id: string; districtId: string; cityId?: string | null; policeStationId?: string | null }
      | undefined;
    if (!officer) return res.status(404).json({ error: 'Officer not found.' });
    if (req.user.role !== 'state_admin' && officer.districtId !== req.user.districtId) {
      return res.status(403).json({ error: 'Forbidden: Cross-district SOS resolution denied.' });
    }
    if (isCityRole(req.user.role) && officer.cityId !== req.user.cityId) {
      return res.status(403).json({ error: 'Forbidden: Cross-jurisdiction SOS resolution denied.' });
    }
    if (req.user.role === 'station_commander' && officer.policeStationId !== req.user.policeStationId) {
      return res.status(403).json({ error: 'Forbidden: Cross-station SOS resolution denied.' });
    }

    db.prepare("UPDATE users SET status = 'Available' WHERE id = ?").run(id);

    const openSOSIncidents = db.prepare(`
      SELECT id FROM incidents
      WHERE reporter_id = ? AND priority = 'P1' AND status != 'Resolved' AND status != 'Closed'
    `).all(id) as { id: string }[];

    for (const inc of openSOSIncidents) {
      IncidentService.updateStatus(inc.id, 'Resolved', req.user.id);
    }

    const socketManager = req.app.get('socketManager');
    if (socketManager) {
      const io = socketManager.getIO();
      const statusPayload = {
        userId: id,
        districtId: officer.districtId,
        cityId: officer.cityId || null,
        policeStationId: officer.policeStationId || null,
        status: 'Available',
        lastHeartbeat: Date.now()
      };
      io.to(`district:${officer.districtId}:dispatchers`).emit('officer:status_change', statusPayload);
      if (officer.cityId) io.to(`city:${officer.cityId}`).emit('officer:status_change', statusPayload);
      if (officer.policeStationId) io.to(`station:${officer.policeStationId}`).emit('officer:status_change', statusPayload);
      io.to('state_admins').emit('officer:status_change', statusPayload);

      for (const inc of openSOSIncidents) {
        const incPayload = {
          incidentId: inc.id,
          districtId: officer.districtId,
          cityId: officer.cityId || null,
          policeStationId: officer.policeStationId || null,
          status: 'Resolved'
        };
        io.to(`district:${officer.districtId}:global`).emit('incident:updated', incPayload);
        if (officer.cityId) io.to(`city:${officer.cityId}`).emit('incident:updated', incPayload);
        if (officer.policeStationId) io.to(`station:${officer.policeStationId}`).emit('incident:updated', incPayload);
        io.to('state_admins').emit('incident:updated', incPayload);
      }
    }

    AuditService.log(req.user.id, `Resolved emergency SOS for officer (ID: ${id})`, req.ip || null, officer.districtId);
    res.json({ success: true, message: 'Emergency SOS resolved successfully.' });
  } catch (error) {
    console.error('Error resolving officer SOS:', error);
    res.status(500).json({ error: 'Failed to resolve emergency SOS.' });
  }
});

// GET /api/evidence (Strictly scoped by District -> City -> Police Station -> Officer ownership)
router.get('/evidence', authenticateJWT, requirePermission('evidence:view'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });

  try {
    const scope = resolveRequestScope(req);
    const conditions = ['e.district_id = ?'];
    const params: any[] = [scope.districtId];

    if (req.user.role === 'officer') {
      conditions.push('e.officer_id = ?');
      params.push(req.user.id);
    } else if (scope.policeStationId) {
      conditions.push('(u.police_station_id = ? OR i.police_station_id = ?)');
      params.push(scope.policeStationId, scope.policeStationId);
    } else if (scope.cityId) {
      conditions.push('(u.city_id = ? OR ps.city_id = ? OR i.city_id = ?)');
      params.push(scope.cityId, scope.cityId, scope.cityId);
    }

    const evidence = db.prepare(`
      SELECT e.id, e.officer_id as officerId, u.name as officerName, e.incident_id as incidentId,
             e.assignment_id as assignmentId, e.district_id as districtId, e.description,
             e.file_path as filePath, e.hash, e.hash_verified as hashVerified,
             e.location_lat as locationLat, e.location_lng as locationLng, e.timestamp
      FROM evidence e
      LEFT JOIN users u ON e.officer_id = u.id
      LEFT JOIN police_stations ps ON u.police_station_id = ps.id
      LEFT JOIN incidents i ON e.incident_id = i.id
      WHERE ${conditions.join(' AND ')}
      ORDER BY e.timestamp DESC
    `).all(...params) as any[];

    res.json(
      evidence.map(ev => ({
        ...ev,
        hashVerified: ev.hashVerified === 1
      }))
    );
  } catch (error) {
    return handleApiError(res, error, 'Failed to retrieve evidence.');
  }
});

// POST /api/evidence — Offline-safe field evidence submission linked to incident and assignment
router.post('/evidence', authenticateJWT, requirePermission('evidence:view'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const {
    id: reqId,
    incidentId: rawIncidentId,
    assignmentId: rawAssignmentId,
    idempotencyKey,
    description,
    filePath,
    hash,
    locationLat,
    locationLng,
    timestamp
  } = req.body || {};

  if (!filePath || typeof filePath !== 'string') {
    return res.status(400).json({ error: 'Evidence filePath/data payload is required.' });
  }

  try {
    const evId = typeof reqId === 'string' && reqId.trim() ? reqId.trim() : `ev_${crypto.randomUUID()}`;
    const safeIdempotencyKey =
      typeof idempotencyKey === 'string' && idempotencyKey.trim() ? idempotencyKey.trim() : evId;
    let resolvedIncidentId =
      typeof rawIncidentId === 'string' && rawIncidentId.trim() ? rawIncidentId.trim() : null;
    const resolvedAssignmentId =
      typeof rawAssignmentId === 'string' && rawAssignmentId.trim() ? rawAssignmentId.trim() : null;
    let targetCityId = req.user.cityId || null;
    let targetStationId = req.user.policeStationId || null;

    if (resolvedAssignmentId) {
      const assignment = DispatchService.getAssignmentById(resolvedAssignmentId);
      if (!assignment) {
        return res.status(404).json({ error: 'Target assignment not found.' });
      }
      if (assignment.districtId !== req.user.districtId && req.user.role !== 'state_admin') {
        return res.status(403).json({ error: 'Forbidden: Assignment is outside your district scope.' });
      }
      if (
        req.user.role === 'officer' &&
        !(
          (assignment.assigneeType === 'officer' && assignment.assigneeId === req.user.id) ||
          (assignment.assigneeType === 'team' && req.user.teamId && assignment.assigneeId === req.user.teamId)
        )
      ) {
        return res.status(403).json({ error: 'Forbidden: Officer can only upload evidence to their assigned mission.' });
      }
      if (!resolvedIncidentId) {
        resolvedIncidentId = assignment.incidentId;
      }
      targetCityId = assignment.cityId ?? targetCityId;
      targetStationId = assignment.policeStationId ?? targetStationId;
    }

    if (resolvedIncidentId) {
      const incident = IncidentService.getIncidentById(resolvedIncidentId);
      if (!incident) {
        return res.status(404).json({ error: 'Target incident not found.' });
      }
      if (!canAccessIncident(req.user, incident)) {
        return res.status(403).json({ error: 'Forbidden: Incident is outside your organisational scope.' });
      }
      targetCityId = incident.cityId ?? targetCityId;
      targetStationId = incident.policeStationId ?? targetStationId;
    }

    const existingDup = db
      .prepare(
        `SELECT id, officer_id as officerId, incident_id as incidentId, assignment_id as assignmentId,
                district_id as districtId, description, file_path as filePath, hash,
                hash_verified as hashVerified, location_lat as locationLat, location_lng as locationLng, timestamp
         FROM evidence
         WHERE id = ? OR idempotency_key = ?
         LIMIT 1`
      )
      .get(evId, safeIdempotencyKey) as any | undefined;

    if (existingDup) {
      return res.status(200).json({
        success: true,
        duplicate: true,
        evidence: { ...existingDup, hashVerified: existingDup.hashVerified === 1 }
      });
    }

    const cleanBase64 = filePath.includes(',') ? filePath.split(',')[1] : filePath;
    const rawBytes = Buffer.from(cleanBase64, 'base64');

    // SEC-06: Per-evidence size cap (5 MB decoded)
    const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;
    if (rawBytes.length > MAX_EVIDENCE_BYTES) {
      return res.status(400).json({ error: `Evidence file too large. Maximum allowed size is 5 MB (received ${(rawBytes.length / 1024 / 1024).toFixed(2)} MB).` });
    }

    // SEC-06: MIME/magic-bytes validation — only JPEG, PNG, WebP, GIF, PDF allowed
    const isValidImageBytes =
      (rawBytes[0] === 0xFF && rawBytes[1] === 0xD8 && rawBytes[2] === 0xFF) || // JPEG
      (rawBytes[0] === 0x89 && rawBytes[1] === 0x50 && rawBytes[2] === 0x4E && rawBytes[3] === 0x47) || // PNG
      (rawBytes[0] === 0x52 && rawBytes[1] === 0x49 && rawBytes[2] === 0x46 && rawBytes[3] === 0x46 && rawBytes[8] === 0x57 && rawBytes[9] === 0x45 && rawBytes[10] === 0x42 && rawBytes[11] === 0x50) || // WebP
      (rawBytes[0] === 0x47 && rawBytes[1] === 0x49 && rawBytes[2] === 0x46) || // GIF
      (rawBytes[0] === 0x25 && rawBytes[1] === 0x50 && rawBytes[2] === 0x44 && rawBytes[3] === 0x46); // PDF
    if (rawBytes.length > 0 && !isValidImageBytes) {
      AuditService.log(
        req.user.id,
        `SECURITY: Rejected evidence upload with invalid file type (ID: ${evId}, size: ${rawBytes.length} bytes)`,
        req.ip || null,
        req.user.districtId
      );
      return res.status(400).json({ error: 'Invalid evidence file type. Only JPEG, PNG, WebP, GIF, and PDF files are accepted.' });
    }

    const computedHash = crypto.createHash('sha256').update(rawBytes).digest('hex');
    const providedHash = typeof hash === 'string' ? hash.trim() : '';
    const finalHash = !providedHash || providedHash.startsWith('sha256-fallback-') ? computedHash : providedHash;
    const hashVerified = !providedHash || providedHash.startsWith('sha256-fallback-') || computedHash === providedHash ? 1 : 0;

    if (!hashVerified) {
      AuditService.log(
        req.user.id,
        `SECURITY WARNING: HTTP evidence ${evId} failed SHA-256 verification`,
        req.ip || null,
        req.user.districtId
      );
    }

    const safeTs = typeof timestamp === 'number' && Number.isFinite(timestamp) ? timestamp : Date.now();
    const safeDesc = typeof description === 'string' && description.trim() ? description.trim() : 'Field Evidence';
    const safeLat = typeof locationLat === 'number' && Number.isFinite(locationLat) ? locationLat : null;
    const safeLng = typeof locationLng === 'number' && Number.isFinite(locationLng) ? locationLng : null;

    db.prepare(`
      INSERT INTO evidence (
        id, officer_id, incident_id, assignment_id, idempotency_key,
        district_id, description, file_path, hash, hash_verified, location_lat, location_lng, timestamp
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      evId,
      req.user.id,
      resolvedIncidentId,
      resolvedAssignmentId,
      safeIdempotencyKey,
      req.user.districtId,
      safeDesc,
      filePath,
      finalHash,
      hashVerified,
      safeLat,
      safeLng,
      safeTs
    );

    if (resolvedIncidentId) {
      IncidentService.appendTimelineRecord({
        incidentId: resolvedIncidentId,
        assignmentId: resolvedAssignmentId,
        districtId: req.user.districtId,
        cityId: targetCityId,
        policeStationId: targetStationId,
        actorId: req.user.id,
        actorName: req.user.name,
        actorRole: req.user.role,
        eventType: 'evidence.uploaded',
        summary: `Evidence ${evId} uploaded by ${req.user.name} (${safeDesc})`,
        details: {
          evidenceId: evId,
          assignmentId: resolvedAssignmentId,
          hashVerified: hashVerified === 1,
          lat: safeLat,
          lng: safeLng
        },
        occurredAt: safeTs
      });
    }

    const storedEvidence = {
      id: evId,
      officerId: req.user.id,
      officerName: req.user.name,
      incidentId: resolvedIncidentId,
      assignmentId: resolvedAssignmentId,
      districtId: req.user.districtId,
      cityId: targetCityId,
      policeStationId: targetStationId,
      description: safeDesc,
      filePath,
      hash: finalHash,
      hashVerified: hashVerified === 1,
      locationLat: safeLat,
      locationLng: safeLng,
      timestamp: safeTs
    };

    const socketManager = req.app.get('socketManager');
    if (socketManager) {
      emitScopedEvent(
        socketManager,
        'evidence:receive',
        { districtId: req.user.districtId, cityId: targetCityId, policeStationId: targetStationId },
        storedEvidence
      );
      if (req.user.policeStationId && req.user.policeStationId !== targetStationId) {
        socketManager.getIO().to(`station:${req.user.policeStationId}`).emit('evidence:receive', storedEvidence);
      }
      if (resolvedIncidentId) {
        emitScopedEvent(
          socketManager,
          'timeline:updated',
          { districtId: req.user.districtId, cityId: targetCityId, policeStationId: targetStationId },
          { incidentId: resolvedIncidentId }
        );
      }
    }

    AuditService.log(
      req.user.id,
      `Uploaded field evidence via REST (${safeDesc}, ID: ${evId}, Verified: ${hashVerified === 1})`,
      req.ip || null,
      req.user.districtId
    );
    res.status(201).json({ success: true, evidence: storedEvidence });
  } catch (error) {
    return handleApiError(res, error, 'Failed to store field evidence.');
  }
});

// POST /api/officer/telemetry — Field responder GPS & availability telemetry upload
router.post('/officer/telemetry', authenticateJWT, requireRole('officer', 'station_commander'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { lat, lng, heading, speed, accuracy, battery, status, networkQuality } = req.body || {};

  try {
    const hasCoords =
      typeof lat === 'number' && Number.isFinite(lat) && typeof lng === 'number' && Number.isFinite(lng);
    const safeLoc = hasCoords
      ? {
        lat,
        lng,
        heading: typeof heading === 'number' && Number.isFinite(heading) ? heading : 0,
        speed: typeof speed === 'number' && Number.isFinite(speed) ? speed : 0,
        accuracy: typeof accuracy === 'number' && Number.isFinite(accuracy) ? accuracy : undefined
      }
      : undefined;

    HeartbeatService.recordHeartbeat({
      userId: req.user.id,
      battery: typeof battery === 'number' && Number.isFinite(battery) ? Math.min(100, Math.max(0, Math.round(battery))) : 100,
      status: typeof status === 'string' && status.trim() ? status.trim() : 'Available',
      networkQuality: typeof networkQuality === 'string' && networkQuality.trim() ? networkQuality.trim() : 'LTE/Wi-Fi',
      location: safeLoc
    });

    const now = Date.now();
    const socketManager = req.app.get('socketManager');
    if (socketManager) {
      emitScopedEvent(
        socketManager,
        'officer:telemetry',
        {
          districtId: req.user.districtId,
          cityId: req.user.cityId || null,
          policeStationId: req.user.policeStationId || null
        },
        {
          userId: req.user.id,
          districtId: req.user.districtId,
          cityId: req.user.cityId || null,
          policeStationId: req.user.policeStationId || null,
          battery: typeof battery === 'number' ? battery : 100,
          status: typeof status === 'string' ? status : 'Available',
          networkQuality: typeof networkQuality === 'string' ? networkQuality : 'LTE/Wi-Fi',
          location: safeLoc || null,
          accuracy: safeLoc?.accuracy ?? null,
          lastTelemetryAt: safeLoc ? now : null,
          locationStatus: safeLoc ? 'live' : 'unavailable',
          lastHeartbeat: now
        }
      );
    }

    res.json({
      success: true,
      recordedAt: now,
      locationRecorded: Boolean(safeLoc)
    });
  } catch (error) {
    return handleApiError(res, error, 'Failed to record officer telemetry.');
  }
});

// POST /api/evidence/:id/verify
router.post('/evidence/:id/verify', authenticateJWT, requirePermission('evidence:verify'), (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });

  try {
    const ev = db.prepare(`
      SELECT e.id, e.file_path as filePath, e.hash, e.district_id as districtId,
             COALESCE(u.city_id, ps.city_id, i.city_id) as cityId
      FROM evidence e
      LEFT JOIN users u ON e.officer_id = u.id
      LEFT JOIN police_stations ps ON u.police_station_id = ps.id
      LEFT JOIN incidents i ON e.incident_id = i.id
      WHERE e.id = ?
    `).get(id) as
      | { id: string; filePath: string; hash: string; districtId: string; cityId?: string | null }
      | undefined;

    if (!ev) return res.status(404).json({ error: 'Evidence record not found.' });
    if (req.user.role !== 'state_admin' && ev.districtId !== req.user.districtId) {
      return res.status(403).json({ error: 'Forbidden: Cross-district evidence verification denied.' });
    }
    if (isCityRole(req.user.role) && ev.cityId !== req.user.cityId) {
      return res.status(403).json({ error: 'Forbidden: Cross-jurisdiction evidence verification denied.' });
    }

    let computedHash = '';
    let verified = false;
    if (ev.filePath) {
      const cleanBase64 = ev.filePath.includes(',') ? ev.filePath.split(',')[1] : ev.filePath;
      const rawBuffer = Buffer.from(cleanBase64, 'base64');
      computedHash = crypto.createHash('sha256').update(rawBuffer).digest('hex');
      verified = computedHash === ev.hash;
    }

    db.prepare('UPDATE evidence SET hash_verified = ? WHERE id = ?').run(verified ? 1 : 0, id);
    res.json({ id, verified, storedHash: ev.hash, computedHash });
  } catch (error) {
    console.error('Error verifying evidence hash:', error);
    res.status(500).json({ error: 'Verification failed.' });
  }
});

// =====================================================================
// POLICE STATIONS & DISTRICT FACILITIES (OFFLINE-FIRST DIRECTORY + READINESS)
// =====================================================================

// GET /api/credentials/directory (Strictly scoped operational logins directory; denies officers & non-user-managers)
router.get('/credentials/directory', authenticateJWT, requireRole('state_admin', 'dispatcher', 'city_commander', 'station_commander'), (req: AuthenticatedRequest, res: Response) => {
  try {
    const isState = req.user?.role === 'state_admin';
    const scope = resolveRequestScope(req);

    const districtLogins =
      isState || req.user?.role === 'dispatcher'
        ? (db.prepare(`
            SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.district_id as districtId,
                   d.name as districtName, d.code as districtCode
            FROM users u
            LEFT JOIN districts d ON u.district_id = d.id
            WHERE u.role = 'dispatcher' ${isState && !req.query.districtId ? '' : 'AND u.district_id = ?'}
            ORDER BY d.name ASC, u.badge_number ASC
          `).all(...(isState && !req.query.districtId ? [] : [scope.districtId])) as any[])
        : [];

    const cityLogins =
      req.user?.role !== 'station_commander'
        ? (db.prepare(`
            SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.district_id as districtId,
                   u.city_id as cityId, c.name as cityName, d.name as districtName, d.code as districtCode
            FROM users u
            LEFT JOIN cities c ON u.city_id = c.id
            LEFT JOIN districts d ON u.district_id = d.id
            WHERE u.role IN ('city_commander', 'city_dispatcher')
              ${scope.cityId ? 'AND u.city_id = ?' : isState && !req.query.districtId ? '' : 'AND u.district_id = ?'}
            ORDER BY d.name ASC, c.name ASC, u.badge_number ASC
          `).all(...(scope.cityId ? [scope.cityId] : isState && !req.query.districtId ? [] : [scope.districtId])) as any[])
        : [];

    const stationLogins = db.prepare(`
      SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.district_id as districtId,
             COALESCE(u.city_id, ps.city_id) as cityId, c.name as cityName,
             u.police_station_id as policeStationId, ps.name as policeStationName, ps.circle_name as circleName,
             d.name as districtName, d.code as districtCode
      FROM users u
      LEFT JOIN police_stations ps ON u.police_station_id = ps.id
      LEFT JOIN cities c ON COALESCE(u.city_id, ps.city_id) = c.id
      LEFT JOIN districts d ON u.district_id = d.id
      WHERE u.role = 'station_commander'
        ${scope.policeStationId ? 'AND u.police_station_id = ?' : scope.cityId ? 'AND COALESCE(u.city_id, ps.city_id) = ?' : isState && !req.query.districtId ? '' : 'AND u.district_id = ?'}
      ORDER BY d.name ASC, ps.name ASC
    `).all(
      ...(scope.policeStationId
        ? [scope.policeStationId]
        : scope.cityId
          ? [scope.cityId]
          : isState && !req.query.districtId
            ? []
            : [scope.districtId])
    ) as any[];

    const officerLogins = db.prepare(`
      SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.district_id as districtId,
             COALESCE(u.city_id, ps.city_id) as cityId, c.name as cityName,
             u.police_station_id as policeStationId, ps.name as policeStationName,
             d.name as districtName, d.code as districtCode
      FROM users u
      LEFT JOIN police_stations ps ON u.police_station_id = ps.id
      LEFT JOIN cities c ON COALESCE(u.city_id, ps.city_id) = c.id
      LEFT JOIN districts d ON u.district_id = d.id
      WHERE u.role = 'officer'
        ${scope.policeStationId ? 'AND u.police_station_id = ?' : scope.cityId ? 'AND COALESCE(u.city_id, ps.city_id) = ?' : isState && !req.query.districtId ? '' : 'AND u.district_id = ?'}
      ORDER BY d.name ASC, ps.name ASC, u.badge_number ASC
    `).all(
      ...(scope.policeStationId
        ? [scope.policeStationId]
        : scope.cityId
          ? [scope.cityId]
          : isState && !req.query.districtId
            ? []
            : [scope.districtId])
    ) as any[];

    const exposePin = process.env.NODE_ENV !== 'production' || process.env.HERO_EXPOSE_DEMO_PIN === '1';
    const defaultPin = exposePin ? (process.env.HERO_DEFAULT_PIN || 'police') : undefined;
    const attachPin = (r: Record<string, unknown>) => (exposePin ? { ...r, defaultPin } : r);

    res.json({
      ...(exposePin ? { defaultPin } : {}),
      districtDispatchers: districtLogins.map(attachPin),
      cityUsers: cityLogins.map(attachPin),
      stationCommanders: stationLogins.map(attachPin),
      officers: officerLogins.map(attachPin)
    });
  } catch (error) {
    return handleApiError(res, error, 'Failed to load credentials directory.');
  }
});

// GET /api/cities (Basic read-only jurisdiction directory lookup scoped by District & City)
router.get('/cities', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  try {
    const scope = resolveRequestScope(req);
    const includeInactive = req.query.includeInactive === 'true';
    const rawType = typeof req.query.type === 'string' ? req.query.type.trim().toLowerCase() : '';
    const jurisdictionType = rawType === 'city' || rawType === 'campus' ? rawType : undefined;
    let cities = StationDirectoryService.getCitiesByDistrict(scope.districtId, {
      includeInactive,
      jurisdictionType
    });
    if (scope.cityId) {
      cities = cities.filter(c => c.id === scope.cityId);
    }
    res.json(cities);
  } catch (error) {
    return handleApiError(res, error, 'Failed to load cities/jurisdictions.');
  }
});

// GET /api/cities/:id (Retrieve a jurisdiction by ID or code within actor scope)
router.get('/cities/:id', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  try {
    const scope = resolveRequestScope(req);
    const param = String(req.params.id || '').trim();
    const city = StationDirectoryService.getCityById(param) || StationDirectoryService.getCityByCode(param);
    if (!city) {
      return res.status(404).json({ error: 'City / operational jurisdiction not found.' });
    }
    if (req.user?.role !== 'state_admin' && city.districtId !== scope.districtId) {
      return res.status(403).json({ error: 'Forbidden: Cross-district jurisdiction access denied.' });
    }
    if (scope.cityId && city.id !== scope.cityId) {
      return res.status(403).json({ error: 'Forbidden: Cross-jurisdiction access denied.' });
    }
    res.json(city);
  } catch (error) {
    return handleApiError(res, error, 'Failed to retrieve jurisdiction.');
  }
});

// GET /api/cities/:id/police-stations (Stations linked to a jurisdiction within actor scope)
router.get('/cities/:id/police-stations', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  try {
    const scope = resolveRequestScope(req);
    const param = String(req.params.id || '').trim();
    const city = StationDirectoryService.getCityById(param) || StationDirectoryService.getCityByCode(param);
    if (!city) {
      return res.status(404).json({ error: 'City / operational jurisdiction not found.' });
    }
    if (req.user?.role !== 'state_admin' && city.districtId !== scope.districtId) {
      return res.status(403).json({ error: 'Forbidden: Cross-district jurisdiction access denied.' });
    }
    if (scope.cityId && city.id !== scope.cityId) {
      return res.status(403).json({ error: 'Forbidden: Cross-jurisdiction access denied.' });
    }
    let stations = StationDirectoryService.getStationsByCity(city.id);
    if (scope.policeStationId) {
      stations = stations.filter(s => s.id === scope.policeStationId);
    }
    res.json(stations);
  } catch (error) {
    return handleApiError(res, error, 'Failed to load police stations for jurisdiction.');
  }
});

// GET /api/police-stations
router.get('/police-stations', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  try {
    const scope = resolveRequestScope(req);
    const districtId = scope.districtId;
    const stationScopeId = scope.policeStationId;
    const cityIdFilter = scope.cityId;
    const circle = typeof req.query.circle === 'string' && req.query.circle.trim() ? req.query.circle.trim().toLowerCase() : null;
    const search = typeof req.query.search === 'string' && req.query.search.trim() ? req.query.search.trim().toLowerCase() : null;

    const stations = (stationScopeId
      ? db.prepare(`
          SELECT ps.id, ps.code, ps.name, ps.district_id as districtId,
                 ps.city_id as cityId, c.name as cityName, c.jurisdiction_type as jurisdictionType,
                 ps.division_name as divisionName, ps.subdivision_name as subdivisionName,
                 ps.circle_name as circleName, ps.mandal_name as mandalName, ps.village_name as villageName,
                 ps.phone_no as phoneNo, ps.lat, ps.lng, ps.xmin, ps.ymin, ps.xmax, ps.ymax,
                 ps.source, ps.status, ps.created_by as createdBy, ps.created_at as createdAt,
                 d.name as districtName, d.code as districtCode
          FROM police_stations ps
          LEFT JOIN districts d ON ps.district_id = d.id
          LEFT JOIN cities c ON ps.city_id = c.id
          WHERE ps.district_id = ? AND ps.id = ?
          ORDER BY ps.name ASC
        `).all(districtId, stationScopeId)
      : db.prepare(`
          SELECT ps.id, ps.code, ps.name, ps.district_id as districtId,
                 ps.city_id as cityId, c.name as cityName, c.jurisdiction_type as jurisdictionType,
                 ps.division_name as divisionName, ps.subdivision_name as subdivisionName,
                 ps.circle_name as circleName, ps.mandal_name as mandalName, ps.village_name as villageName,
                 ps.phone_no as phoneNo, ps.lat, ps.lng, ps.xmin, ps.ymin, ps.xmax, ps.ymax,
                 ps.source, ps.status, ps.created_by as createdBy, ps.created_at as createdAt,
                 d.name as districtName, d.code as districtCode
          FROM police_stations ps
          LEFT JOIN districts d ON ps.district_id = d.id
          LEFT JOIN cities c ON ps.city_id = c.id
          WHERE ps.district_id = ?
          ORDER BY CASE WHEN ps.id = 'ps_kkd_aditya_hackathon' THEN 0 ELSE 1 END, ps.circle_name ASC, ps.name ASC
        `).all(districtId)) as any[];

    const officerCounts = db.prepare(`
      SELECT police_station_id as psId,
             COUNT(*) as totalOfficers,
             SUM(CASE WHEN status NOT IN ('Offline', 'Lost Connection') THEN 1 ELSE 0 END) as onlineOfficers
      FROM users WHERE district_id = ? AND role = 'officer' AND police_station_id IS NOT NULL
      GROUP BY police_station_id
    `).all(districtId) as Array<{ psId: string; totalOfficers: number; onlineOfficers: number }>;

    const incidentCounts = db.prepare(`
      SELECT police_station_id as psId, COUNT(*) as activeIncidents
      FROM incidents WHERE district_id = ? AND status NOT IN ('Resolved', 'Closed') AND police_station_id IS NOT NULL
      GROUP BY police_station_id
    `).all(districtId) as Array<{ psId: string; activeIncidents: number }>;

    const facilityCounts = db.prepare(`
      SELECT police_station_id as psId, COUNT(*) as totalFacilities
      FROM facilities WHERE district_id = ? AND police_station_id IS NOT NULL
      GROUP BY police_station_id
    `).all(districtId) as Array<{ psId: string; totalFacilities: number }>;

    const commanders = db.prepare(`
      SELECT police_station_id as psId, badge_number as badgeNumber, name
      FROM users WHERE district_id = ? AND role = 'station_commander' AND police_station_id IS NOT NULL
    `).all(districtId) as Array<{ psId: string; badgeNumber: string; name: string }>;

    const offMap = new Map(officerCounts.map(r => [r.psId, r]));
    const incMap = new Map(incidentCounts.map(r => [r.psId, r.activeIncidents]));
    const facMap = new Map(facilityCounts.map(r => [r.psId, r.totalFacilities]));
    const shoMap = new Map(commanders.map(r => [r.psId, r]));

    const enriched = stations
      .map(s => ({
        ...s,
        officerCount: offMap.get(s.id)?.totalOfficers || 0,
        onlineOfficerCount: offMap.get(s.id)?.onlineOfficers || 0,
        activeIncidentCount: incMap.get(s.id) || 0,
        facilityCount: facMap.get(s.id) || 0,
        commanderBadgeNumber: shoMap.get(s.id)?.badgeNumber || `sho_${s.id.replace(/^ps_/, '')}`,
        commanderName: shoMap.get(s.id)?.name || `${s.name} PS Commander`
      }))
      .filter(s => {
        if (cityIdFilter && s.cityId !== cityIdFilter) return false;
        if (circle && !(s.circleName || '').toLowerCase().includes(circle)) return false;
        if (
          search &&
          !(
            s.name.toLowerCase().includes(search) ||
            (s.circleName || '').toLowerCase().includes(search) ||
            (s.mandalName || '').toLowerCase().includes(search) ||
            (s.code || '').toLowerCase().includes(search)
          )
        ) {
          return false;
        }
        return true;
      });

    res.json(enriched);
  } catch (error) {
    return handleApiError(res, error, 'Failed to load police stations.');
  }
});

// POST /api/police-stations (District Command / State Admin creates a new police station or outpost inside scoped district)
router.post('/police-stations', authenticateJWT, requirePermission('admin:manage_hierarchy'), (req: AuthenticatedRequest, res: Response) => {
  const { name, code, circleName, subdivisionName, divisionName, mandalName, phoneNo, lat, lng } = req.body || {};
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Police station name is required.' });
  }

  try {
    const scope = resolveRequestScope(req);
    const districtId = scope.districtId;
    const cityId = scope.cityId;
    const district = db.prepare('SELECT id, code, center_lat as centerLat, center_lng as centerLng FROM districts WHERE id = ?').get(districtId) as
      | { id: string; code: string; centerLat: number; centerLng: number }
      | undefined;
    if (!district) {
      return res.status(404).json({ error: 'Target district not found.' });
    }

    const cleanName = name.trim();
    const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    const id = `ps_${district.code.toLowerCase()}_${slug.slice(0, 24)}_${crypto.randomUUID().slice(0, 4)}`;
    const cleanCode = (typeof code === 'string' && code.trim() ? code.trim() : cleanName).toUpperCase();
    const resolvedLat = lat != null && Number.isFinite(Number(lat)) ? Number(lat) : district.centerLat;
    const resolvedLng = lng != null && Number.isFinite(Number(lng)) ? Number(lng) : district.centerLng;
    const now = Date.now();

    db.prepare(`
      INSERT INTO police_stations (
        id, code, name, district_id, city_id, division_name, subdivision_name, circle_name,
        mandal_name, village_name, phone_no, lat, lng, xmin, ymin, xmax, ymax,
        source, status, created_by, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 'district_created', 'active', ?, ?)
    `).run(
      id,
      cleanCode,
      cleanName,
      districtId,
      cityId,
      divisionName?.trim() || null,
      subdivisionName?.trim() || null,
      circleName?.trim() || null,
      mandalName?.trim() || null,
      phoneNo?.trim() || null,
      resolvedLat,
      resolvedLng,
      resolvedLng - 0.02,
      resolvedLat - 0.02,
      resolvedLng + 0.02,
      resolvedLat + 0.02,
      req.user?.id || null,
      now
    );

    const created = db.prepare(`
      SELECT id, code, name, district_id as districtId, city_id as cityId,
             division_name as divisionName, subdivision_name as subdivisionName,
             circle_name as circleName, mandal_name as mandalName, village_name as villageName,
             phone_no as phoneNo, lat, lng, source, status, created_by as createdBy, created_at as createdAt
      FROM police_stations WHERE id = ?
    `).get(id) as any;

    const shoBadge = `sho_${id.replace(/^ps_/, '')}`;
    const defaultPin = process.env.HERO_DEFAULT_PIN || 'police';
    const shoPinHash = bcrypt.hashSync(defaultPin, 10);
    db.prepare(`
      INSERT OR IGNORE INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, city_id, police_station_id, last_heartbeat)
      VALUES (?, ?, ?, ?, 'station_commander', 'Offline', 100, NULL, ?, ?, ?, ?)
    `).run(`u_sho_${id}`, shoBadge, shoPinHash, `${cleanName} PS Commander`, districtId, cityId, id, now);

    AuditService.log(req.user?.id || null, `Created police station "${cleanName}" (Login: ${shoBadge}) in district ${districtId}`, req.ip || null, districtId);
    CloudSyncService.enqueue('police_station', id, districtId, created);

    res.status(201).json({
      ...created,
      commanderBadgeNumber: shoBadge,
      commanderPin: defaultPin
    });
  } catch (error) {
    return handleApiError(res, error, 'Failed to create police station.');
  }
});

// POST /api/police-stations/:id/commander (Provision Station Commander strictly within District or City scope)
router.post('/police-stations/:id/commander', authenticateJWT, requireRole('state_admin', 'dispatcher', 'city_commander'), (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { badgeNumber, name, pin } = req.body || {};

  try {
    const station = db.prepare('SELECT id, code, name, district_id as districtId, city_id as cityId FROM police_stations WHERE id = ?').get(id) as
      | { id: string; code: string; name: string; districtId: string; cityId?: string | null }
      | undefined;
    if (!station) return res.status(404).json({ error: 'Police station not found.' });
    if (req.user?.role !== 'state_admin' && station.districtId !== req.user?.districtId) {
      return res.status(403).json({ error: 'Forbidden: Cross-district station assignment denied.' });
    }
    if (req.user?.role === 'city_commander' && station.cityId !== req.user?.cityId) {
      return res.status(403).json({ error: 'Forbidden: City Commander cannot assign commanders to stations outside their jurisdiction.' });
    }

    const cleanBadge =
      typeof badgeNumber === 'string' && badgeNumber.trim()
        ? badgeNumber.trim()
        : `sho_${station.id.replace(/^ps_/, '').slice(0, 18)}`;
    const commanderName =
      typeof name === 'string' && name.trim() ? name.trim() : `${station.name} PS Commander`;
    const effectivePin = typeof pin === 'string' && pin.trim() ? pin.trim() : 'police';
    const userId = `u_${crypto.randomUUID().slice(0, 8)}`;
    const pinHash = bcrypt.hashSync(effectivePin, 10);

    db.prepare(`
      INSERT INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, city_id, police_station_id, last_heartbeat)
      VALUES (?, ?, ?, ?, 'station_commander', 'Offline', 100, NULL, ?, ?, ?, ?)
    `).run(userId, cleanBadge, pinHash, commanderName, station.districtId, station.cityId || null, station.id, Date.now());

    AuditService.log(req.user?.id || null, `Created Station Commander ${cleanBadge} for ${station.name}`, req.ip || null, station.districtId);

    res.status(201).json({
      id: userId,
      badgeNumber: cleanBadge,
      pin: effectivePin,
      name: commanderName,
      role: 'station_commander',
      districtId: station.districtId,
      cityId: station.cityId || null,
      policeStationId: station.id,
      policeStationName: station.name
    });
  } catch (error: any) {
    if (error?.message?.includes('UNIQUE')) {
      return res.status(409).json({ error: 'Commander badge/login ID already exists.' });
    }
    console.error('Error assigning station commander:', error);
    res.status(500).json({ error: 'Failed to create station commander.' });
  }
});

// GET /api/facilities/district-summary (Statewide for state_admin; strictly own district for dispatcher; denied to lower scopes)
router.get('/facilities/district-summary', authenticateJWT, requireRole('state_admin', 'dispatcher'), (req: AuthenticatedRequest, res: Response) => {
  try {
    const isState = req.user?.role === 'state_admin';
    const districts = (isState
      ? db.prepare('SELECT id, code, name, status, last_sync_at as lastSyncAt FROM districts ORDER BY name ASC').all()
      : db.prepare('SELECT id, code, name, status, last_sync_at as lastSyncAt FROM districts WHERE id = ? ORDER BY name ASC').all(req.user!.districtId)) as Array<{
        id: string;
        code: string;
        name: string;
        status: string;
        lastSyncAt: number | null;
      }>;

    const psStats = db.prepare(`
      SELECT district_id as districtId, COUNT(*) as count
      FROM police_stations WHERE status != 'offline'
      GROUP BY district_id
    `).all() as Array<{ districtId: string; count: number }>;

    const offStats = db.prepare(`
      SELECT district_id as districtId,
             COUNT(*) as totalOfficers,
             SUM(CASE WHEN status NOT IN ('Offline', 'Lost Connection') THEN 1 ELSE 0 END) as onlineOfficers
      FROM users WHERE role = 'officer'
      GROUP BY district_id
    `).all() as Array<{ districtId: string; totalOfficers: number; onlineOfficers: number }>;

    const facStats = db.prepare(`
      SELECT district_id as districtId, category,
             COUNT(*) as units,
             SUM(total_capacity) as totalCapacity,
             SUM(available_count) as availableCount,
             SUM(personnel_count) as personnelCount
      FROM facilities
      GROUP BY district_id, category
    `).all() as Array<{
      districtId: string;
      category: string;
      units: number;
      totalCapacity: number;
      availableCount: number;
      personnelCount: number;
    }>;

    const psMap = new Map(psStats.map(r => [r.districtId, r.count]));
    const offMap = new Map(offStats.map(r => [r.districtId, r]));

    const rows = districts.map(d => {
      const distFacs = facStats.filter(f => f.districtId === d.id);
      const getCat = (cat: string) => distFacs.find(f => f.category === cat);
      const policeFac = getCat('police');
      const crpfFac = getCat('crpf');
      const rescueFac = getCat('rescue');
      const medicalFac = getCat('medical');
      const offs = offMap.get(d.id);

      return {
        districtId: d.id,
        districtCode: d.code,
        districtName: d.name,
        districtStatus: d.status,
        policeStations: psMap.get(d.id) || 0,
        totalOfficers: offs?.totalOfficers || 0,
        onlineOfficers: offs?.onlineOfficers || 0,
        policeFacilities: policeFac?.units || 0,
        policePersonnel: policeFac?.personnelCount || 0,
        crpfUnits: crpfFac?.units || 0,
        crpfAvailable: crpfFac?.availableCount || 0,
        crpfPersonnel: crpfFac?.personnelCount || 0,
        rescueUnits: rescueFac?.units || 0,
        rescueAvailable: rescueFac?.availableCount || 0,
        rescuePersonnel: rescueFac?.personnelCount || 0,
        medicalHospitals: medicalFac?.units || 0,
        medicalBedsAvailable: medicalFac?.availableCount || 0,
        medicalBedsTotal: medicalFac?.totalCapacity || 0
      };
    });

    res.json(rows);
  } catch (error) {
    console.error('Error compiling district facility summary:', error);
    res.status(500).json({ error: 'Failed to load district facilities summary.' });
  }
});

// GET /api/facilities (Strictly scoped to actor's district -> city -> station)
router.get('/facilities', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  try {
    const scope = resolveRequestScope(req);
    const districtId = scope.districtId;
    const cityId = scope.cityId;
    const stationId = scope.policeStationId;
    const category =
      typeof req.query.category === 'string' && ['police', 'crpf', 'rescue', 'medical'].includes(req.query.category)
        ? req.query.category
        : null;

    const conditions = ['f.district_id = ?'];
    const params: any[] = [districtId];
    if (stationId) {
      conditions.push('f.police_station_id = ?');
      params.push(stationId);
    } else if (cityId) {
      conditions.push('(f.city_id = ? OR ps.city_id = ?)');
      params.push(cityId, cityId);
    }
    if (category) {
      conditions.push('f.category = ?');
      params.push(category);
    }

    const items = db.prepare(`
      SELECT f.id, f.district_id as districtId, f.city_id as cityId, f.police_station_id as policeStationId,
             ps.name as policeStationName, f.category, f.sub_type as subType, f.name,
             f.status, f.total_capacity as totalCapacity, f.available_count as availableCount,
             f.personnel_count as personnelCount, f.contact_no as contactNo, f.address,
             f.lat, f.lng, f.source, f.notes, f.updated_by as updatedBy, f.updated_at as updatedAt
      FROM facilities f
      LEFT JOIN police_stations ps ON f.police_station_id = ps.id
      WHERE ${conditions.join(' AND ')}
      ORDER BY f.category ASC, f.name ASC
    `).all(...params) as any[];

    const psCountRow = (stationId
      ? { count: 1 }
      : cityId
        ? db.prepare(`SELECT COUNT(*) as count FROM police_stations WHERE district_id = ? AND city_id = ? AND status != 'offline'`).get(districtId, cityId)
        : db.prepare(`SELECT COUNT(*) as count FROM police_stations WHERE district_id = ? AND status != 'offline'`).get(districtId)) as { count: number };

    const officerRow = (stationId
      ? db.prepare(`
          SELECT COUNT(*) as total,
                 SUM(CASE WHEN status NOT IN ('Offline', 'Lost Connection') THEN 1 ELSE 0 END) as online
          FROM users WHERE district_id = ? AND role = 'officer' AND police_station_id = ?
        `).get(districtId, stationId)
      : cityId
        ? db.prepare(`
            SELECT COUNT(*) as total,
                   SUM(CASE WHEN status NOT IN ('Offline', 'Lost Connection') THEN 1 ELSE 0 END) as online
            FROM users WHERE district_id = ? AND role = 'officer' AND city_id = ?
          `).get(districtId, cityId)
        : db.prepare(`
            SELECT COUNT(*) as total,
                   SUM(CASE WHEN status NOT IN ('Offline', 'Lost Connection') THEN 1 ELSE 0 END) as online
            FROM users WHERE district_id = ? AND role = 'officer'
          `).get(districtId)) as { total: number; online: number | null };

    const sumCat = (cat: string) => {
      const catItems = items.filter(i => i.category === cat);
      return {
        units: catItems.length,
        totalCapacity: catItems.reduce((s, x) => s + (x.totalCapacity || 0), 0),
        availableCount: catItems.reduce((s, x) => s + (x.availableCount || 0), 0),
        personnelCount: catItems.reduce((s, x) => s + (x.personnelCount || 0), 0)
      };
    };

    res.json({
      facilities: items,
      summary: {
        policeStationsCount: psCountRow?.count || 0,
        totalOfficers: officerRow?.total || 0,
        onlineOfficers: officerRow?.online || 0,
        police: sumCat('police'),
        crpf: sumCat('crpf'),
        rescue: sumCat('rescue'),
        medical: sumCat('medical')
      }
    });
  } catch (error) {
    return handleApiError(res, error, 'Failed to load facilities.');
  }
});

// POST /api/facilities
router.post('/facilities', authenticateJWT, requirePermission('stations:manage_resources'), (req: AuthenticatedRequest, res: Response) => {
  const { category, subType, name, status, totalCapacity, availableCount, personnelCount, contactNo, address, lat, lng, notes } = req.body || {};
  if (!['police', 'crpf', 'rescue', 'medical'].includes(category) || !name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Valid category (police | crpf | rescue | medical) and facility name are required.' });
  }

  try {
    const scope = resolveRequestScope(req);
    const districtId = scope.districtId;
    const policeStationId = scope.policeStationId || null;
    let cityId = scope.cityId || null;
    if (!cityId && policeStationId) {
      const st = db.prepare('SELECT city_id as cityId FROM police_stations WHERE id = ?').get(policeStationId) as
        | { cityId?: string | null }
        | undefined;
      cityId = st?.cityId ?? null;
    }

    const id = `fac_${category}_${crypto.randomUUID().slice(0, 8)}`;
    const now = Date.now();
    const safeStatus = ['available', 'partial', 'busy', 'offline'].includes(status) ? status : 'available';
    const cap = Math.max(0, Number(totalCapacity || 0));
    const avail = Math.max(0, Number(availableCount ?? cap));
    const pers = Math.max(0, Number(personnelCount || 0));

    db.prepare(`
      INSERT INTO facilities (
        id, district_id, city_id, police_station_id, category, sub_type, name, status,
        total_capacity, available_count, personnel_count, contact_no, address,
        lat, lng, source, notes, updated_by, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'operator', ?, ?, ?)
    `).run(
      id,
      districtId,
      cityId,
      policeStationId,
      category,
      (typeof subType === 'string' && subType.trim()) || category.toUpperCase(),
      name.trim(),
      safeStatus,
      cap,
      avail,
      pers,
      contactNo?.trim() || null,
      address?.trim() || null,
      lat != null && Number.isFinite(Number(lat)) ? Number(lat) : null,
      lng != null && Number.isFinite(Number(lng)) ? Number(lng) : null,
      notes?.trim() || null,
      req.user?.id || null,
      now
    );

    const created = db.prepare(`
      SELECT id, district_id as districtId, city_id as cityId, police_station_id as policeStationId,
             category, sub_type as subType, name, status,
             total_capacity as totalCapacity, available_count as availableCount,
             personnel_count as personnelCount, contact_no as contactNo, address,
             lat, lng, source, notes, updated_by as updatedBy, updated_at as updatedAt
      FROM facilities WHERE id = ?
    `).get(id) as any;

    AuditService.log(req.user?.id || null, `Added ${category} facility "${name.trim()}" in ${districtId}`, req.ip || null, districtId);
    CloudSyncService.enqueue('facility', id, districtId, created);

    res.status(201).json(created);
  } catch (error) {
    return handleApiError(res, error, 'Failed to create facility.');
  }
});

// PUT /api/facilities/:id
router.put('/facilities/:id', authenticateJWT, requirePermission('stations:manage_resources'), (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  try {
    const existing = db.prepare('SELECT id, district_id as districtId, city_id as cityId, police_station_id as policeStationId FROM facilities WHERE id = ?').get(id) as
      | { id: string; districtId: string; cityId: string | null; policeStationId: string | null }
      | undefined;
    if (!existing) return res.status(404).json({ error: 'Facility not found.' });
    if (req.user?.role !== 'state_admin' && existing.districtId !== req.user?.districtId) {
      return res.status(403).json({ error: 'Forbidden: Cross-district facility update denied.' });
    }
    if (isCityRole(req.user?.role) && existing.cityId !== req.user?.cityId) {
      return res.status(403).json({ error: 'Forbidden: Cross-jurisdiction facility update denied.' });
    }
    if (req.user?.role === 'station_commander' && existing.policeStationId !== req.user.policeStationId) {
      return res.status(403).json({ error: 'Forbidden: Facility belongs to another police station.' });
    }

    const { status, totalCapacity, availableCount, personnelCount, notes } = req.body || {};
    const now = Date.now();
    db.prepare(`
      UPDATE facilities
      SET status = COALESCE(?, status),
          total_capacity = COALESCE(?, total_capacity),
          available_count = COALESCE(?, available_count),
          personnel_count = COALESCE(?, personnel_count),
          notes = COALESCE(?, notes),
          updated_by = ?,
          updated_at = ?
      WHERE id = ?
    `).run(
      ['available', 'partial', 'busy', 'offline'].includes(status) ? status : null,
      totalCapacity != null ? Math.max(0, Number(totalCapacity)) : null,
      availableCount != null ? Math.max(0, Number(availableCount)) : null,
      personnelCount != null ? Math.max(0, Number(personnelCount)) : null,
      typeof notes === 'string' ? notes : null,
      req.user?.id || null,
      now,
      id
    );

    const updated = db.prepare(`
      SELECT id, district_id as districtId, police_station_id as policeStationId,
             category, sub_type as subType, name, status,
             total_capacity as totalCapacity, available_count as availableCount,
             personnel_count as personnelCount, contact_no as contactNo, address,
             lat, lng, source, notes, updated_by as updatedBy, updated_at as updatedAt
      FROM facilities WHERE id = ?
    `).get(id) as any;

    CloudSyncService.enqueue('facility', id, existing.districtId, updated);
    res.json(updated);
  } catch (error) {
    console.error('Error updating facility:', error);
    res.status(500).json({ error: 'Failed to update facility.' });
  }
});

// =====================================================================
// STATE ADMIN & DISTRICT SYNC ROUTES (DISTRICT -> STATE = ONLINE ONLY)
// =====================================================================

// GET /api/sync/status
router.get('/sync/status', authenticateJWT, requirePermission('dashboard:view'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const scope = resolveRequestScope(req);
    await CloudSyncService.checkCloudReachable();
    res.json(CloudSyncService.getStatus(scope.districtId));
  } catch (error) {
    return handleApiError(res, error, 'Failed to read sync status.');
  }
});

// GET /api/admin/node-status — Authenticated operational node info (SEC-05 replacement for /health operational data)
router.get('/admin/node-status', authenticateJWT, requirePermission('dashboard:view'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const scope = resolveRequestScope(req);
    const os = await import('os');
    const lanIPs: string[] = [];
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
      for (const net of interfaces[name] || []) {
        if (net.family === 'IPv4' && !net.internal) lanIPs.push(net.address);
      }
    }
    res.json({
      status: 'Operational',
      mode: 'District Command Node',
      districtId: scope.districtId,
      lanIPs,
      syncStatus: CloudSyncService.getStatus(scope.districtId),
      timestamp: Date.now()
    });
  } catch (error) {
    return handleApiError(res, error, 'Failed to read node status.');
  }
});

// POST /api/sync/incidents — Bulk offline & peer-relayed incident sync with ID-based merge
router.post('/sync/incidents', authenticateJWT, requirePermission('incidents:create'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const rawIncidents = Array.isArray(req.body?.incidents) ? req.body.incidents : [];
  if (rawIncidents.length === 0) {
    return res.json({ success: true, createdCount: 0, mergedCount: 0, results: [] });
  }
  if (rawIncidents.length > 50) {
    return res.status(400).json({ error: 'Batch size exceeds limit (max 50 incidents per request).' });
  }

  try {
    const scope = resolveRequestScope(req);
    const socketManager = req.app.get('socketManager');
    let createdCount = 0;
    let mergedCount = 0;
    const results: Array<{ id: string; incident: any; created: boolean; deduplicated: boolean }> = [];

    for (const item of rawIncidents) {
      const incidentType = typeof item?.incidentType === 'string' && item.incidentType.trim() ? item.incidentType.trim() : 'other';
      const title =
        typeof item?.title === 'string' && item.title.trim()
          ? item.title.trim()
          : `${incidentType.charAt(0).toUpperCase() + incidentType.slice(1)} Incident`;
      const { incident, created, deduplicated } = IncidentService.upsertOfflineIncident({
        id: typeof item?.id === 'string' ? item.id : undefined,
        idempotencyKey: typeof item?.idempotencyKey === 'string' ? item.idempotencyKey : undefined,
        incidentType,
        title,
        description: typeof item?.description === 'string' ? item.description : '',
        priority: ['P1', 'P2', 'P3', 'P4'].includes(item?.priority) ? item.priority : undefined,
        lat: typeof item?.locationLat === 'number' ? item.locationLat : typeof item?.lat === 'number' ? item.lat : null,
        lng: typeof item?.locationLng === 'number' ? item.locationLng : typeof item?.lng === 'number' ? item.lng : null,
        peopleAffected: item?.peopleAffected != null ? Number(item.peopleAffected) : 0,
        photoData: typeof item?.photoData === 'string' ? item.photoData : null,
        reporterId:
          typeof item?.reporterId === 'string' && item.reporterId.trim() ? item.reporterId.trim() : req.user.id,
        districtId: scope.districtId,
        timestamp: typeof item?.timestamp === 'number' ? item.timestamp : undefined,
        relayedVia: item?.relayedVia ?? item?.relayedByPeers ?? null,
        sourceDeviceId: typeof item?.originDeviceId === 'string' ? item.originDeviceId : null
      });
      if (created) createdCount += 1;
      else mergedCount += 1;
      broadcastIncidentToHierarchy(socketManager, incident);
      results.push({ id: incident.id, incident, created, deduplicated });
    }

    res.json({
      success: true,
      createdCount,
      mergedCount,
      results
    });
  } catch (error) {
    return handleApiError(res, error, 'Failed to sync offline incidents.');
  }
});

// POST /api/sync/batch — Unified outbox ingestion with RBAC checks, idempotent receipt replay & conflict detection
router.post('/sync/batch', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const rawOps = Array.isArray(req.body?.operations) ? req.body.operations : [];
  if (rawOps.length === 0) {
    return res.status(400).json({ error: 'operations array is required.' });
  }
  if (rawOps.length > 50) {
    return res.status(400).json({ error: 'Batch size exceeds limit (max 50 operations per request).' });
  }

  try {
    const results = SyncCoordinatorService.processBatch(req.user, rawOps, req.ip || null);
    const socketManager = req.app.get('socketManager');
    if (socketManager) {
      for (const r of results) {
        if (!r.ok || r.deduplicated) continue;
        if (r.entityType === 'assignment_status' || r.entityType === 'assignment_note') {
          const asn = r.serverState as any;
          if (asn?.incidentId) {
            emitScopedEvent(
              socketManager,
              'assignment:updated',
              {
                districtId: asn.districtId || req.user.districtId,
                cityId: asn.cityId || null,
                policeStationId: asn.policeStationId || null,
                assigneeId: asn.assigneeType === 'officer' ? asn.assigneeId : null,
                teamId: asn.assigneeType === 'team' ? asn.assigneeId : null
              },
              { assignment: asn }
            );
            emitScopedEvent(
              socketManager,
              'timeline:updated',
              {
                districtId: asn.districtId || req.user.districtId,
                cityId: asn.cityId || null,
                policeStationId: asn.policeStationId || null
              },
              { incidentId: asn.incidentId }
            );
          }
        } else if (r.entityType === 'city_settings') {
          const settings = r.serverState as any;
          if (settings?.cityId) {
            emitScopedEvent(
              socketManager,
              'city:settings_updated',
              { districtId: settings.districtId, cityId: settings.cityId },
              { settings }
            );
          }
        }
      }
    }

    res.json({
      success: true,
      processedAt: Date.now(),
      results
    });
  } catch (error) {
    return handleApiError(res, error, 'Failed to process sync batch.');
  }
});

// GET /api/sync/changes?since=<ts> — Checkpointed scoped REST delta recovery after reconnect or restart
router.get('/sync/changes', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    const since = req.query.since ? Number(req.query.since) : 0;
    const payload = SyncCoordinatorService.getDeltaChanges(req.user, scope, since);
    res.json(payload);
  } catch (error) {
    return handleApiError(res, error, 'Failed to fetch delta sync changes.');
  }
});

// GET /api/sync/conflicts — Scoped conflict inspection for operators and field reconciliation
router.get('/sync/conflicts', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    const statusParam = typeof req.query.status === 'string' ? req.query.status : 'pending';
    const valid = ['pending', 'resolved', 'dismissed', 'all'].includes(statusParam)
      ? (statusParam as 'pending' | 'resolved' | 'dismissed' | 'all')
      : 'pending';
    const items = SyncCoordinatorService.listConflicts(scope, valid);
    res.json({
      items: req.user.role === 'officer' ? items.filter(i => i.actorId === req.user!.id) : items
    });
  } catch (error) {
    return handleApiError(res, error, 'Failed to load sync conflicts.');
  }
});

// POST /api/sync/conflicts/:id/resolve — Mark a recorded sync conflict as resolved or dismissed
router.post('/sync/conflicts/:id/resolve', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const resolution = req.body?.resolution === 'dismissed' ? 'dismissed' : 'resolved';
  try {
    const updated = SyncCoordinatorService.resolveConflict(req.params.id, req.user, resolution);
    if (!updated) return res.status(404).json({ error: 'Sync conflict record not found.' });
    res.json({ success: true, conflict: updated });
  } catch (error: any) {
    if (error?.code === 403) return res.status(403).json({ error: error.message });
    return handleApiError(res, error, 'Failed to resolve sync conflict.');
  }
});

// POST /api/sync/trigger (District -> State Connectivity is Online Only)
router.post('/sync/trigger', authenticateJWT, requirePermission('admin:manage_hierarchy'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const scope = resolveRequestScope(req);
    const districtId = scope.districtId;
    const online = await CloudSyncService.checkCloudReachable(true);
    if (!online) {
      return res.status(503).json({
        success: false,
        pushedCount: 0,
        pulledUpdates: 0,
        cloudConfigured: CloudSyncService.getCloudConfig().configured,
        onlineOnly: true,
        linkOnline: false,
        error: 'Offline: District-to-State connectivity is online-only. Local operations remain queued safely.'
      });
    }
    const result = await CloudSyncService.syncNow(districtId);
    res.json({ ...result, onlineOnly: true, linkOnline: result.success });
  } catch (error) {
    return handleApiError(res, error, 'Failed to trigger sync.');
  }
});

// POST /api/sync/set-active-district (Restricted strictly to state_admin — Dispatchers cannot switch district node hub)
router.post('/sync/set-active-district', authenticateJWT, requireRole('state_admin'), async (req: AuthenticatedRequest, res: Response) => {
  const { districtId } = req.body;
  if (!districtId) {
    return res.status(400).json({ error: 'districtId is required.' });
  }
  const exists = db.prepare('SELECT id, name, code FROM districts WHERE id = ?').get(districtId) as
    | { id: string; name: string; code: string }
    | undefined;
  if (!exists) {
    return res.status(404).json({ error: 'District not found locally. Sync from State Cloud first.' });
  }
  setActiveDistrictId(districtId);
  AuditService.log(req.user?.id || null, `Switched District Node active hub to ${exists.name} (${exists.code})`, req.ip || null, districtId);
  res.json({ success: true, district: exists });
});

// POST /api/sync/import-bundle
router.post('/sync/import-bundle', authenticateJWT, requireRole('dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  try {
    const imported = CloudSyncService.importDistrictBundle(req.body);
    AuditService.log(req.user?.id || null, `Imported offline provisioning bundle for district ${imported.districtId}`, req.ip || null, imported.districtId);
    res.json({ success: true, ...imported });
  } catch (error: any) {
    res.status(400).json({ error: error?.message || 'Invalid bundle format.' });
  }
});

// GET /api/state/overview
router.get('/state/overview', authenticateJWT, requireRole('state_admin'), requireOnlineStateLink, (req: AuthenticatedRequest, res: Response) => {
  try {
    const districts = db.prepare(`
      SELECT id, code, name, state_name as stateName, center_lat as centerLat, center_lng as centerLng,
             status, last_sync_at as lastSyncAt, created_at as createdAt
      FROM districts
      ORDER BY created_at ASC
    `).all() as any[];

    const summaries = districts.map(d => {
      const officerStats = db.prepare(`
        SELECT
          COUNT(*) as totalOfficers,
          SUM(CASE WHEN status NOT IN ('Offline', 'Lost Connection') THEN 1 ELSE 0 END) as onlineOfficers,
          SUM(CASE WHEN status = 'Emergency' THEN 1 ELSE 0 END) as sosCount
        FROM users WHERE district_id = ? AND role = 'officer'
      `).get(d.id) as { totalOfficers: number; onlineOfficers: number | null; sosCount: number | null };

      const incidentStats = db.prepare(`
        SELECT
          COUNT(*) as activeIncidents,
          SUM(CASE WHEN priority = 'P1' THEN 1 ELSE 0 END) as p1Count
        FROM incidents WHERE district_id = ? AND status != 'Closed' AND status != 'Resolved'
      `).get(d.id) as { activeIncidents: number; p1Count: number | null };

      const pendingSync = db.prepare(`
        SELECT COUNT(*) as count FROM cloud_sync_queue WHERE district_id = ? AND status = 'pending'
      `).get(d.id) as { count: number };

      return {
        ...d,
        totalOfficers: officerStats?.totalOfficers || 0,
        onlineOfficers: officerStats?.onlineOfficers || 0,
        sosCount: officerStats?.sosCount || 0,
        activeIncidents: incidentStats?.activeIncidents || 0,
        p1Count: incidentStats?.p1Count || 0,
        pendingSyncCount: pendingSync?.count || 0
      };
    });

    const cutoff48h = Date.now() - 48 * 60 * 60 * 1000;
    const incidents = db.prepare(`
      SELECT id, title, description, priority, status,
             location_lat as locationLat, location_lng as locationLng,
             reporter_id as reporterId, assignee_id as assigneeId,
             district_id as districtId,
             police_station_id as policeStationId,
             police_station_name as policeStationName,
             timestamp, timeline,
             COALESCE(ping_count, 1) as pingCount,
             COALESCE(call_attempts, 0) as callAttempts,
             COALESCE(verification_status, 'pending_call') as verificationStatus,
             escalated_at as escalatedAt,
             assigned_team_id as assignedTeamId
      FROM incidents
      WHERE timestamp >= ? OR status NOT IN ('Closed', 'Resolved')
      ORDER BY timestamp DESC
      LIMIT 300
    `).all(cutoff48h) as any[];

    const officersRaw = db.prepare(`
      SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.status, u.battery,
             u.team_id as teamId, t.name as teamName, u.district_id as districtId,
             u.police_station_id as policeStationId, ps.name as policeStationName,
             u.last_heartbeat as lastHeartbeat
      FROM users u
      LEFT JOIN teams t ON u.team_id = t.id
      LEFT JOIN police_stations ps ON u.police_station_id = ps.id
      WHERE u.role = 'officer'
    `).all() as any[];

    const latestGpsStmt = db.prepare(`
      SELECT latitude, longitude, heading, speed, accuracy, network_quality as networkQuality, timestamp
      FROM gps_logs
      WHERE officer_id = ?
      ORDER BY timestamp DESC
      LIMIT 1
    `);

    const officers = officersRaw.map(off => ({
      ...off,
      location: latestGpsStmt.get(off.id) || null
    }));

    const auditLogs = AuditService.getRecentLogs(50);

    const queueTotals = db.prepare(`
      SELECT
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pendingSyncTotal,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failedSyncTotal,
        SUM(CASE WHEN status = 'synced' THEN 1 ELSE 0 END) as syncedTotal
      FROM cloud_sync_queue
    `).get() as { pendingSyncTotal: number | null; failedSyncTotal: number | null; syncedTotal: number | null };

    const cloudConfig = CloudSyncService.getCloudConfig();

    res.json({
      districts: summaries,
      incidents,
      officers,
      auditLogs,
      health: {
        status: 'Operational',
        activeDistrictId: getActiveDistrictId(),
        cloudConfigured: cloudConfig.configured,
        pendingSyncTotal: queueTotals?.pendingSyncTotal || 0,
        failedSyncTotal: queueTotals?.failedSyncTotal || 0,
        syncedTotal: queueTotals?.syncedTotal || 0,
        lanIPs: getLocalLanIPs(),
        timestamp: Date.now()
      }
    });
  } catch (error) {
    console.error('Error building state overview:', error);
    res.status(500).json({ error: 'Failed to load state overview.' });
  }
});

// POST /api/state/districts
router.post('/state/districts', authenticateJWT, requireRole('state_admin'), requireOnlineStateLink, (req: AuthenticatedRequest, res: Response) => {
  const { name, code, stateName, centerLat, centerLng, officerCount, defaultPin } = req.body;
  if (!name || !code) {
    return res.status(400).json({ error: 'District name and code are required.' });
  }

  try {
    const cleanCode = String(code).trim().toUpperCase();
    const id = `d_${cleanCode.toLowerCase()}_${crypto.randomUUID().slice(0, 6)}`;
    const now = Date.now();
    const plainNodeKey = `hk_${crypto.randomBytes(16).toString('hex')}`;
    const nodeKeyHash = crypto.createHash('sha256').update(plainNodeKey).digest('hex');

    db.prepare(`
      INSERT INTO districts (id, code, name, state_name, center_lat, center_lng, node_key_hash, status, last_sync_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'provisioning', NULL, ?)
    `).run(
      id,
      cleanCode,
      name.trim(),
      (stateName || 'Andhra Pradesh').trim(),
      Number(centerLat ?? 17.6868),
      Number(centerLng ?? 83.2185),
      nodeKeyHash,
      now
    );

    // Seed default Alpha/Bravo teams for the new district
    const insertTeam = db.prepare('INSERT INTO teams (id, name, description, color, district_id) VALUES (?, ?, ?, ?, ?)');
    insertTeam.run(`${id}_t1`, 'Alpha Team', `${name} Frontline Rescue`, '#00E5FF', id);
    insertTeam.run(`${id}_t2`, 'Bravo Team', `${name} Perimeter Containment`, '#FFD600', id);

    AuditService.log(req.user?.id || null, `Created District Hub: ${name} (${cleanCode})`, req.ip || null, id);

    let deployedOfficers: any[] = [];
    const parsedCount = Number(officerCount || 0);
    if (Number.isInteger(parsedCount) && parsedCount > 0 && parsedCount <= 50) {
      deployedOfficers = generateSequentialOfficers({
        districtId: id,
        count: parsedCount,
        defaultPin: typeof defaultPin === 'string' && defaultPin.trim() ? defaultPin.trim() : 'police',
        actorId: req.user?.id || null,
        ipAddress: req.ip || null
      });
    }

    res.status(201).json({
      district: {
        id,
        code: cleanCode,
        name: name.trim(),
        stateName: (stateName || 'Andhra Pradesh').trim(),
        centerLat: Number(centerLat ?? 17.6868),
        centerLng: Number(centerLng ?? 83.2185),
        status: 'provisioning',
        lastSyncAt: null,
        createdAt: now
      },
      nodeKey: plainNodeKey,
      deployedOfficers
    });
  } catch (error: any) {
    if (error?.message?.includes('UNIQUE')) {
      return res.status(409).json({ error: 'District code already exists.' });
    }
    console.error('Error creating district:', error);
    res.status(500).json({ error: 'Failed to create district.' });
  }
});

// POST /api/state/users (Assign dispatcher, city_commander, city_dispatcher, station_commander, or officer with validated hierarchy)
router.post('/state/users', authenticateJWT, requireRole('state_admin'), requireOnlineStateLink, (req: AuthenticatedRequest, res: Response) => {
  const { badgeNumber, name, pin, role, districtId, cityId, policeStationId, teamId } = req.body || {};
  const allowedStateAssigned: UserRole[] = ['officer', 'dispatcher', 'city_commander', 'city_dispatcher', 'station_commander'];
  if (!badgeNumber || !name || !pin || !districtId || !allowedStateAssigned.includes(role)) {
    return res.status(400).json({
      error: 'badgeNumber, name, pin, districtId, and valid role (officer|dispatcher|city_commander|city_dispatcher|station_commander) are required.'
    });
  }

  try {
    const distExists = db.prepare('SELECT id FROM districts WHERE id = ?').get(districtId);
    if (!distExists) {
      return res.status(404).json({ error: 'Target district not found.' });
    }

    let resolvedCityId: string | null = typeof cityId === 'string' && cityId.trim() ? cityId.trim() : null;
    const resolvedStationId: string | null = typeof policeStationId === 'string' && policeStationId.trim() ? policeStationId.trim() : null;

    if (resolvedStationId) {
      const station = db
        .prepare('SELECT id, district_id as districtId, city_id as cityId FROM police_stations WHERE id = ?')
        .get(resolvedStationId) as { id: string; districtId: string; cityId?: string | null } | undefined;
      if (!station || station.districtId !== districtId) {
        return res.status(400).json({ error: 'Assigned policeStationId does not belong to target districtId.' });
      }
      if (resolvedCityId && station.cityId && station.cityId !== resolvedCityId) {
        return res.status(400).json({ error: 'Assigned policeStationId does not belong to target cityId.' });
      }
      if (!resolvedCityId && station.cityId) {
        resolvedCityId = station.cityId;
      }
    }

    if (resolvedCityId) {
      const city = db
        .prepare('SELECT id, district_id as districtId FROM cities WHERE id = ?')
        .get(resolvedCityId) as { id: string; districtId: string } | undefined;
      if (!city || city.districtId !== districtId) {
        return res.status(400).json({ error: 'Assigned cityId does not belong to target districtId.' });
      }
    }

    if (isCityRole(role) && !resolvedCityId) {
      return res.status(400).json({ error: `Valid cityId is required for role "${role}".` });
    }
    if (role === 'station_commander' && !resolvedStationId) {
      return res.status(400).json({ error: 'Valid policeStationId is required for role "station_commander".' });
    }

    const id = `u_${crypto.randomUUID().slice(0, 8)}`;
    const pinHash = bcrypt.hashSync(String(pin), 10);
    db.prepare(`
      INSERT INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, city_id, police_station_id, last_heartbeat)
      VALUES (?, ?, ?, ?, ?, 'Offline', 100, ?, ?, ?, ?, ?)
    `).run(id, badgeNumber.trim(), pinHash, name.trim(), role, teamId || null, districtId, resolvedCityId, resolvedStationId, Date.now());

    AuditService.log(req.user?.id || null, `Assigned ${role} ${name} (${badgeNumber}) to district ${districtId}`, req.ip || null, districtId);

    res.status(201).json({
      id,
      badgeNumber: badgeNumber.trim(),
      name: name.trim(),
      role,
      districtId,
      cityId: resolvedCityId,
      policeStationId: resolvedStationId,
      teamId: teamId || null,
      status: 'Offline'
    });
  } catch (error: any) {
    if (error?.message?.includes('UNIQUE')) {
      return res.status(409).json({ error: 'Badge number already exists.' });
    }
    console.error('Error assigning user to district:', error);
    res.status(500).json({ error: 'Failed to assign user.' });
  }
});

// GET /api/state/districts/:id/bundle (Download offline provisioning JSON)
router.get('/state/districts/:id/bundle', authenticateJWT, requireRole('state_admin'), requireOnlineStateLink, (req: AuthenticatedRequest, res: Response) => {
  const bundle = CloudSyncService.exportDistrictBundle(req.params.id);
  if (!bundle) {
    return res.status(404).json({ error: 'District not found.' });
  }
  res.json(bundle);
});

// ============================================================================
// Unified Event, Incident Lifecycle, Verification, Timeline & Dispatch Routes
// ============================================================================

function canAccessScopedEntity(
  user: NonNullable<AuthenticatedRequest['user']>,
  target: { districtId: string; cityId?: string | null; policeStationId?: string | null; assigneeId?: string | null; reporterId?: string | null }
): boolean {
  return canAccessIncident(user, {
    districtId: target.districtId,
    cityId: target.cityId ?? null,
    policeStationId: target.policeStationId ?? null,
    assigneeId: target.assigneeId ?? null,
    reporterId: target.reporterId ?? ''
  });
}

// POST /api/events — Ingest incoming emergency or telemetry event (Gateway OR authenticated personnel)
router.post('/events', authenticateGatewayOrPermission('incidents:create'), (req: AuthenticatedRequest, res: Response) => {
  const {
    idempotencyKey,
    sourceType,
    sourceEventId,
    senderDeviceId,
    senderPhone,
    reporterId,
    incidentId,
    districtId,
    cityId,
    policeStationId,
    eventType,
    title,
    description,
    lat,
    lng,
    locationAccuracy,
    locationTimestamp,
    urgencyHint,
    confidenceHint,
    deliveryStatus,
    payload,
    occurredAt,
    autoCreateIncident
  } = req.body || {};

  if (!eventType || typeof eventType !== 'string' || !eventType.trim()) {
    return res.status(400).json({ error: 'eventType is required.' });
  }

  try {
    let scopedDistrictId = typeof districtId === 'string' && districtId.trim() ? districtId.trim() : undefined;
    let scopedCityId = typeof cityId === 'string' && cityId.trim() ? cityId.trim() : undefined;
    let scopedStationId = typeof policeStationId === 'string' && policeStationId.trim() ? policeStationId.trim() : undefined;

    if (!req.isGatewayClient && req.user) {
      const scope = resolveAuthoritativeScope(req.user, {
        districtId: scopedDistrictId,
        cityId: scopedCityId,
        policeStationId: scopedStationId
      });
      scopedDistrictId = scope.districtId;
      scopedCityId = scope.cityId ?? scopedCityId;
      scopedStationId = scope.policeStationId ?? scopedStationId;
    }

    if (incidentId) {
      const targetIncident = IncidentService.getIncidentById(String(incidentId));
      if (!targetIncident) {
        return res.status(404).json({ error: 'Target incidentId not found.' });
      }
      if (!req.isGatewayClient && req.user && !canAccessIncident(req.user, targetIncident)) {
        return res.status(403).json({ error: 'Forbidden: Target incident is outside your organisational scope.' });
      }
    }

    const result = EventService.ingestEvent({
      idempotencyKey,
      sourceType,
      sourceEventId,
      senderDeviceId,
      senderPhone,
      reporterId: reporterId || req.user?.id,
      incidentId,
      districtId: scopedDistrictId,
      cityId: scopedCityId,
      policeStationId: scopedStationId,
      eventType: eventType.trim(),
      title,
      description,
      lat: typeof lat === 'number' ? lat : lat !== undefined && lat !== null ? Number(lat) : null,
      lng: typeof lng === 'number' ? lng : lng !== undefined && lng !== null ? Number(lng) : null,
      locationAccuracy: typeof locationAccuracy === 'number' ? locationAccuracy : null,
      locationTimestamp: typeof locationTimestamp === 'number' ? locationTimestamp : null,
      urgencyHint,
      confidenceHint,
      deliveryStatus,
      payload,
      occurredAt: typeof occurredAt === 'number' ? occurredAt : undefined,
      autoCreateIncident: typeof autoCreateIncident === 'boolean' ? autoCreateIncident : true,
      actorId: req.user?.id || null
    });

    const socketManager = req.app.get('socketManager');
    emitScopedEvent(
      socketManager,
      'event:received',
      {
        districtId: result.event.districtId,
        cityId: result.event.cityId,
        policeStationId: result.event.policeStationId
      },
      result
    );
    if (result.incident) {
      broadcastIncidentToHierarchy(socketManager, result.incident, {
        emitReceived: result.createdIncident
      });
    }

    res.status(result.createdEvent ? 201 : 200).json(result);
  } catch (error) {
    return handleApiError(res, error, 'Failed to ingest emergency event.');
  }
});

// GET /api/city/overview — Jurisdiction-scoped operational KPIs, priority queue, dispatch summary & recent timeline
router.get('/city/overview', authenticateJWT, requireRole('city_commander', 'city_dispatcher', 'dispatcher', 'state_admin'), requirePermission('dashboard:view'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    if (isCityRole(req.user.role) && !scope.cityId) {
      return res.status(403).json({ error: 'Forbidden: Missing operational city assignment.' });
    }
    const overview = IncidentService.getCityOperationalOverview({
      districtId: scope.districtId,
      cityId: scope.cityId,
      policeStationId: scope.policeStationId
    });
    const cityProfile = scope.cityId ? StationDirectoryService.getCityById(scope.cityId) : null;
    const latestEvents = EventService.queryEvents({
      districtId: scope.districtId,
      cityId: scope.cityId ?? undefined,
      policeStationId: scope.policeStationId ?? undefined,
      sort: 'newest',
      page: 1,
      pageSize: 10
    });

    res.json({
      city: cityProfile,
      latestEvents: latestEvents.items,
      ...overview
    });
  } catch (error) {
    return handleApiError(res, error, 'Failed to load city operational overview.');
  }
});

// GET /api/city/resources — Jurisdiction-scoped resource directory and server-derived availability
router.get('/city/resources', authenticateJWT, requireRole('city_commander', 'city_dispatcher', 'dispatcher', 'state_admin'), requirePermission('incidents:view'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    if (isCityRole(req.user.role) && !scope.cityId) {
      return res.status(403).json({ error: 'Forbidden: Missing operational city assignment.' });
    }
    const directory = DispatchService.getCityResourceDirectory({
      districtId: scope.districtId,
      cityId: scope.cityId,
      policeStationId: scope.policeStationId
    });
    res.json(directory);
  } catch (error) {
    return handleApiError(res, error, 'Failed to load city resource directory.');
  }
});

// GET /api/city/map — Strictly jurisdiction-scoped operational GIS snapshot (incidents, events, stations, telemetry, boundaries)
router.get('/city/map', authenticateJWT, requireRole('city_commander', 'city_dispatcher', 'dispatcher', 'state_admin'), requirePermission('incidents:view'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    if (isCityRole(req.user.role) && !scope.cityId) {
      return res.status(403).json({ error: 'Forbidden: Missing operational city assignment.' });
    }
    if (!scope.cityId) {
      return res.status(400).json({ error: 'cityId query parameter is required for higher-tier map queries.' });
    }

    const timeRangeParam = typeof req.query.timeRange === 'string' ? req.query.timeRange : 'live';
    const validTimeRanges = ['live', 'recent_24h', 'historical'];
    const timeRange = (validTimeRanges.includes(timeRangeParam) ? timeRangeParam : 'live') as
      | 'live'
      | 'recent_24h'
      | 'historical';

    const bbox = parseBboxParam(req.query.bbox);
    const data = CityMapService.buildCityMapData(req.user, scope, {
      timeRange,
      incidentView: typeof req.query.incidentView === 'string' ? (req.query.incidentView as any) : undefined,
      lifecycleState: typeof req.query.lifecycleState === 'string' ? req.query.lifecycleState : undefined,
      urgency: typeof req.query.urgency === 'string' ? req.query.urgency : undefined,
      eventSource: typeof req.query.eventSource === 'string' ? req.query.eventSource : undefined,
      includeLinkedEvents: req.query.includeLinkedEvents !== 'false',
      fromTs: req.query.fromTs ? Number(req.query.fromTs) : undefined,
      toTs: req.query.toTs ? Number(req.query.toTs) : undefined,
      bbox,
      limit: req.query.limit ? Number(req.query.limit) : undefined
    });

    res.json(data);
  } catch (error: any) {
    if (error?.code === 400 || error?.code === 403 || error?.code === 404) {
      return res.status(error.code).json({ error: error.message });
    }
    return handleApiError(res, error, 'Failed to load city operational map.');
  }
});

// GET /api/city/gis/intelligence — Advanced GIS layers, hazard reference envelopes, and straight-line spatial analysis
router.get('/city/gis/intelligence', authenticateJWT, requireRole('city_commander', 'city_dispatcher', 'dispatcher', 'state_admin'), requirePermission('incidents:view'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    if (isCityRole(req.user.role) && !scope.cityId) {
      return res.status(403).json({ error: 'Forbidden: Missing operational city assignment.' });
    }
    if (!scope.cityId) {
      return res.status(400).json({ error: 'cityId query parameter is required for higher-tier GIS intelligence queries.' });
    }

    const parseOptionalNum = (val: unknown, name: string): number | null | undefined => {
      if (val === undefined || val === null || val === '') return undefined;
      const n = Number(val);
      if (!Number.isFinite(n)) {
        throw Object.assign(new Error(`Invalid numeric parameter: ${name}.`), { code: 400 });
      }
      return n;
    };

    const focusLat = parseOptionalNum(req.query.focusLat, 'focusLat');
    const focusLng = parseOptionalNum(req.query.focusLng, 'focusLng');
    const selectLat = parseOptionalNum(req.query.selectLat, 'selectLat');
    const selectLng = parseOptionalNum(req.query.selectLng, 'selectLng');
    const radiusMeters = parseOptionalNum(req.query.radiusMeters, 'radiusMeters') ?? undefined;
    const selectRadiusMeters = parseOptionalNum(req.query.selectRadiusMeters, 'selectRadiusMeters') ?? undefined;
    const fromTs = parseOptionalNum(req.query.fromTs, 'fromTs') ?? undefined;
    const toTs = parseOptionalNum(req.query.toTs, 'toTs') ?? undefined;

    if (radiusMeters !== undefined && (radiusMeters < 100 || radiusMeters > 25000)) {
      return res.status(400).json({ error: 'radiusMeters must be between 100 and 25000 meters.' });
    }
    if (selectRadiusMeters !== undefined && (selectRadiusMeters < 100 || selectRadiusMeters > 25000)) {
      return res.status(400).json({ error: 'selectRadiusMeters must be between 100 and 25000 meters.' });
    }

    const timeRangeParam = typeof req.query.timeRange === 'string' ? req.query.timeRange : 'live';
    const validTimeRanges = ['live', 'recent_24h', 'historical'];
    const timeRange = (validTimeRanges.includes(timeRangeParam) ? timeRangeParam : 'live') as
      | 'live'
      | 'recent_24h'
      | 'historical';

    const payload = CityGisIntelligenceService.buildCityGisIntelligence(req.user, scope, {
      timeRange,
      fromTs,
      toTs,
      focusLat,
      focusLng,
      radiusMeters,
      selectLat,
      selectLng,
      selectRadiusMeters,
      includeRoads: req.query.includeRoads === 'true'
    });

    res.json(payload);
  } catch (error: any) {
    if (error?.code === 400 || error?.code === 403 || error?.code === 404) {
      return res.status(error.code).json({ error: error.message });
    }
    return handleApiError(res, error, 'Failed to compute city GIS intelligence.');
  }
});

// GET /api/events — List events within caller's authoritative organisational scope
router.get('/events', authenticateJWT, requirePermission('incidents:view'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    const incidentId = typeof req.query.incidentId === 'string' && req.query.incidentId.trim() ? req.query.incidentId.trim() : undefined;
    if (incidentId) {
      const incident = IncidentService.getIncidentById(incidentId);
      if (!incident) return res.status(404).json({ error: 'Incident not found.' });
      if (!canAccessIncident(req.user, incident)) {
        return res.status(403).json({ error: 'Forbidden: Incident is outside your organisational scope.' });
      }
    }

    const enrichedMode = req.query.enriched === 'true';
    const unresolvedOnly = req.query.unresolvedOnly === 'true';
    const limit = req.query.limit ? Number(req.query.limit) : undefined;

    if (enrichedMode && req.user.role !== 'officer') {
      const result = EventService.queryEvents({
        districtId: scope.districtId,
        cityId: scope.cityId ?? undefined,
        policeStationId: scope.policeStationId ?? undefined,
        incidentId,
        unresolvedOnly,
        linked:
          req.query.linked === 'linked' || req.query.linked === 'unlinked'
            ? req.query.linked
            : 'all',
        hasLocation:
          req.query.hasLocation === 'with' || req.query.hasLocation === 'without'
            ? req.query.hasLocation
            : 'all',
        sourceType: typeof req.query.sourceType === 'string' ? req.query.sourceType : undefined,
        urgency: typeof req.query.urgency === 'string' ? req.query.urgency : undefined,
        deliveryStatus: typeof req.query.deliveryStatus === 'string' ? req.query.deliveryStatus : undefined,
        ackState:
          req.query.ackState === 'acknowledged' || req.query.ackState === 'unacknowledged'
            ? req.query.ackState
            : 'all',
        verificationState:
          req.query.verificationState === 'awaiting' ||
            req.query.verificationState === 'verified' ||
            req.query.verificationState === 'unable_to_verify' ||
            req.query.verificationState === 'cancelled'
            ? req.query.verificationState
            : 'all',
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        fromTs: req.query.fromTs ? Number(req.query.fromTs) : undefined,
        toTs: req.query.toTs ? Number(req.query.toTs) : undefined,
        sort:
          req.query.sort === 'oldest' || req.query.sort === 'urgency'
            ? req.query.sort
            : 'newest',
        page: req.query.page ? Number(req.query.page) : 1,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : 25
      });
      return res.json(result);
    }

    let events = EventService.listEvents({
      districtId: scope.districtId,
      cityId: scope.cityId ?? undefined,
      policeStationId: scope.policeStationId ?? undefined,
      incidentId,
      unresolvedOnly,
      limit: Number.isFinite(limit) ? limit : undefined
    });

    if (req.user.role === 'officer') {
      events = events.filter(ev => {
        if (ev.reporterId === req.user!.id) return true;
        if (ev.incidentId) {
          const inc = IncidentService.getIncidentById(ev.incidentId);
          return inc ? canAccessIncident(req.user!, inc) : false;
        }
        return false;
      });
    }

    res.json(events);
  } catch (error) {
    return handleApiError(res, error, 'Failed to list events.');
  }
});

// GET /api/events/:id
router.get('/events/:id', authenticateJWT, requirePermission('incidents:view'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const event = EventService.getEventById(req.params.id);
  if (!event) return res.status(404).json({ error: 'Event not found.' });
  if (!canAccessScopedEntity(req.user, event)) {
    return res.status(403).json({ error: 'Forbidden: Event is outside your organisational scope.' });
  }
  res.json(event);
});

// POST /api/events/:id/delivery — Update forwarding/delivery/acknowledgement status separately from verification
router.post('/events/:id/delivery', authenticateGatewayOrPermission('incidents:manage_status'), (req: AuthenticatedRequest, res: Response) => {
  const allowedStatuses: DeliveryStatus[] = [
    'captured',
    'queued',
    'forwarding_attempted',
    'backend_received',
    'acknowledged',
    'failed',
    'unknown'
  ];
  const { deliveryStatus } = req.body || {};
  if (!allowedStatuses.includes(deliveryStatus)) {
    return res.status(400).json({ error: 'Valid deliveryStatus is required.' });
  }

  const existing = EventService.getEventById(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Event not found.' });
  if (!req.isGatewayClient && req.user && !canAccessScopedEntity(req.user, existing)) {
    return res.status(403).json({ error: 'Forbidden: Event is outside your organisational scope.' });
  }

  const updated = EventService.recordDeliveryAttempt(req.params.id, deliveryStatus, req.user?.id || null);
  const socketManager = req.app.get('socketManager');
  if (updated) {
    emitScopedEvent(
      socketManager,
      'event:updated',
      {
        districtId: updated.districtId,
        cityId: updated.cityId,
        policeStationId: updated.policeStationId
      },
      updated
    );
  }
  res.json({ success: true, event: updated });
});

// POST /api/events/:id/link — Manually correlate an event to an existing incident
router.post('/events/:id/link', authenticateJWT, requirePermission('incidents:manage_status'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { incidentId, reason } = req.body || {};
  if (!incidentId) return res.status(400).json({ error: 'incidentId is required.' });

  const existingEvent = EventService.getEventById(req.params.id);
  if (!existingEvent) return res.status(404).json({ error: 'Event not found.' });
  const targetIncident = IncidentService.getIncidentById(String(incidentId));
  if (!targetIncident) return res.status(404).json({ error: 'Target incident not found.' });

  if (!canAccessScopedEntity(req.user, existingEvent) || !canAccessIncident(req.user, targetIncident)) {
    return res.status(403).json({ error: 'Forbidden: Cross-jurisdiction event correlation denied.' });
  }

  const updated = EventService.linkEventToIncident(
    req.params.id,
    targetIncident.id,
    req.user.id,
    req.user.name,
    req.user.role,
    typeof reason === 'string' ? reason : undefined
  );
  const socketManager = req.app.get('socketManager');
  broadcastIncidentToHierarchy(socketManager, targetIncident);
  res.json({ success: true, event: updated, incident: targetIncident });
});

// POST /api/events/:id/unlink — Detach an event from an incident
router.post('/events/:id/unlink', authenticateJWT, requirePermission('incidents:manage_status'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { reason } = req.body || {};
  const existingEvent = EventService.getEventById(req.params.id);
  if (!existingEvent) return res.status(404).json({ error: 'Event not found.' });
  if (!canAccessScopedEntity(req.user, existingEvent)) {
    return res.status(403).json({ error: 'Forbidden: Event is outside your organisational scope.' });
  }

  const updated = EventService.unlinkEventFromIncident(
    req.params.id,
    req.user.id,
    req.user.name,
    req.user.role,
    typeof reason === 'string' ? reason : undefined
  );
  res.json({ success: true, event: updated });
});

// POST /api/events/:id/split — Split an event into its own standalone incident
router.post('/events/:id/split', authenticateJWT, requirePermission('incidents:create'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const existingEvent = EventService.getEventById(req.params.id);
  if (!existingEvent) return res.status(404).json({ error: 'Event not found.' });
  if (!canAccessScopedEntity(req.user, existingEvent)) {
    return res.status(403).json({ error: 'Forbidden: Event is outside your organisational scope.' });
  }

  try {
    const { title, description, urgency, reason } = req.body || {};
    const result = IncidentService.splitEventToNewIncident(req.params.id, req.user.id, {
      title,
      description,
      urgency,
      reason,
      actorName: req.user.name,
      actorRole: req.user.role
    });
    const socketManager = req.app.get('socketManager');
    broadcastIncidentToHierarchy(socketManager, result.newIncident, { emitReceived: true });
    res.status(201).json({ success: true, ...result });
  } catch (error) {
    return handleApiError(res, error, 'Failed to split event into standalone incident.');
  }
});

// POST /api/incidents/merge — Merge duplicate incidents cleanly
router.post('/incidents/merge', authenticateJWT, requirePermission('incidents:manage_status'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { sourceIncidentId, targetIncidentId, reason } = req.body || {};
  if (!sourceIncidentId || !targetIncidentId) {
    return res.status(400).json({ error: 'sourceIncidentId and targetIncidentId are required.' });
  }

  const source = IncidentService.getIncidentById(String(sourceIncidentId));
  const target = IncidentService.getIncidentById(String(targetIncidentId));
  if (!source || !target) return res.status(404).json({ error: 'Source or target incident not found.' });
  if (!canAccessIncident(req.user, source) || !canAccessIncident(req.user, target)) {
    return res.status(403).json({ error: 'Forbidden: Cannot merge incidents outside your organisational scope.' });
  }

  try {
    const result = IncidentService.mergeIncidents(
      source.id,
      target.id,
      req.user.id,
      req.user.name,
      req.user.role,
      typeof reason === 'string' ? reason : undefined
    );
    const socketManager = req.app.get('socketManager');
    broadcastIncidentToHierarchy(socketManager, result.target);
    broadcastIncidentToHierarchy(socketManager, result.source);
    res.json({ success: true, ...result });
  } catch (error) {
    return handleApiError(res, error, 'Failed to merge incidents.');
  }
});

// GET /api/incidents/:id — Unified incident record with events, assignments, verifications, timeline & scoped evidence
router.get('/incidents/:id', authenticateJWT, requirePermission('incidents:view'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const incident = IncidentService.getIncidentById(req.params.id);
  if (!incident) return res.status(404).json({ error: 'Incident not found.' });
  if (!canAccessIncident(req.user, incident)) {
    return res.status(403).json({ error: 'Forbidden: Incident is outside your organisational scope.' });
  }

  const events = EventService.listEvents({ incidentId: incident.id, limit: 200 });
  const assignments = DispatchService.getAssignmentsForIncident(incident.id);
  const verifications = IncidentService.getVerificationsForIncident(incident.id);
  const timeline = IncidentService.getIncidentTimeline(incident.id);
  const mergedChildren = IncidentService.getMergedChildIncidents(incident.id);
  const survivingTarget = incident.mergedIntoIncidentId
    ? IncidentService.getIncidentById(incident.mergedIntoIncidentId)
    : null;
  const currentLifecycle = (incident.lifecycleState || 'received') as IncidentLifecycleState;
  const allowedTransitions = INCIDENT_LIFECYCLE_TRANSITIONS[currentLifecycle] || [];

  const evidenceAuthorized = hasPermission(req.user.role, 'evidence:view');
  let evidence: Array<{
    id: string;
    officerId: string;
    officerName?: string | null;
    incidentId: string | null;
    description: string;
    hash: string;
    hashVerified: boolean;
    locationLat: number | null;
    locationLng: number | null;
    timestamp: number;
    mediaType: 'image' | 'audio' | 'video' | 'document' | 'unknown';
    previewDataUri: string | null;
    retrievalAvailable: boolean;
  }> = [];

  if (evidenceAuthorized) {
    const rawEvidence = db
      .prepare(
        `SELECT e.id, e.officer_id as officerId, u.name as officerName, e.incident_id as incidentId,
                e.assignment_id as assignmentId, e.description, e.file_path as filePath, e.hash,
                e.hash_verified as hashVerified, e.location_lat as locationLat, e.location_lng as locationLng, e.timestamp
         FROM evidence e
         LEFT JOIN users u ON e.officer_id = u.id
         WHERE e.incident_id = ? AND e.district_id = ?
         ORDER BY e.timestamp DESC`
      )
      .all(incident.id, incident.districtId) as Array<{
        id: string;
        officerId: string;
        officerName?: string | null;
        incidentId: string | null;
        assignmentId?: string | null;
        description: string;
        filePath?: string | null;
        hash: string;
        hashVerified: number;
        locationLat: number | null;
        locationLng: number | null;
        timestamp: number;
      }>;

    evidence = rawEvidence.map(ev => {
      const fp = (ev.filePath || '').trim();
      const isInlineDataUri = fp.startsWith('data:image/') || fp.startsWith('data:audio/') || fp.startsWith('data:video/');
      const mediaType: 'image' | 'audio' | 'video' | 'document' | 'unknown' = fp.startsWith('data:image/') || /\.(png|jpe?g|webp|gif)$/i.test(fp)
        ? 'image'
        : fp.startsWith('data:audio/') || /\.(mp3|wav|ogg|m4a)$/i.test(fp)
          ? 'audio'
          : fp.startsWith('data:video/') || /\.(mp4|webm|mov)$/i.test(fp)
            ? 'video'
            : fp.startsWith('data:') || /\.(pdf|txt|doc)$/i.test(fp)
              ? 'document'
              : 'unknown';

      return {
        id: ev.id,
        officerId: ev.officerId,
        officerName: ev.officerName || null,
        incidentId: ev.incidentId,
        assignmentId: ev.assignmentId || null,
        description: ev.description,
        hash: ev.hash,
        hashVerified: ev.hashVerified === 1,
        locationLat: ev.locationLat,
        locationLng: ev.locationLng,
        timestamp: ev.timestamp,
        mediaType,
        // Never leak server filesystem paths to browser clients
        previewDataUri: isInlineDataUri ? fp : null,
        retrievalAvailable: isInlineDataUri
      };
    });
  }

  const escalations = EscalationService.listEscalations(
    { districtId: incident.districtId || getActiveDistrictId(), cityId: incident.cityId },
    { incidentId: incident.id }
  );

  res.json({
    incident,
    events,
    assignments,
    verifications,
    timeline,
    escalations,
    mergedChildren,
    mergedIntoReferenceNumber: survivingTarget?.referenceNumber || survivingTarget?.id || null,
    allowedTransitions,
    evidence,
    evidenceAuthorized
  });
});

// GET /api/incidents/:id/timeline
router.get('/incidents/:id/timeline', authenticateJWT, requirePermission('incidents:view'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const incident = IncidentService.getIncidentById(req.params.id);
  if (!incident) return res.status(404).json({ error: 'Incident not found.' });
  if (!canAccessIncident(req.user, incident)) {
    return res.status(403).json({ error: 'Forbidden: Incident is outside your organisational scope.' });
  }
  res.json(IncidentService.getIncidentTimeline(incident.id));
});

// POST /api/incidents/:id/acknowledge — Operator acknowledges receipt without marking incident verified/confirmed
router.post('/incidents/:id/acknowledge', authenticateJWT, requirePermission('incidents:manage_status'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const incident = IncidentService.getIncidentById(req.params.id);
  if (!incident) return res.status(404).json({ error: 'Incident not found.' });
  if (!canAccessIncident(req.user, incident)) {
    return res.status(403).json({ error: 'Forbidden: Incident is outside your organisational scope.' });
  }

  const { notes } = req.body || {};
  const updated = IncidentService.acknowledgeIncident(
    incident.id,
    req.user.id,
    req.user.name,
    req.user.role,
    typeof notes === 'string' ? notes : undefined
  );
  const socketManager = req.app.get('socketManager');
  if (updated) {
    emitScopedEvent(
      socketManager,
      'incident:acknowledged',
      { districtId: updated.districtId, cityId: updated.cityId, policeStationId: updated.policeStationId },
      { incidentId: updated.id, acknowledgedBy: req.user.id, incident: updated }
    );
    broadcastIncidentToHierarchy(socketManager, updated);
  }
  res.json({ success: true, incident: updated });
});

// POST /api/incidents/:id/lifecycle — Explicit validated lifecycle state transition
router.post('/incidents/:id/lifecycle', authenticateJWT, requirePermission('incidents:manage_status'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { lifecycleState, urgency, notes } = req.body || {};
  if (!lifecycleState || !(lifecycleState in INCIDENT_LIFECYCLE_TRANSITIONS)) {
    return res.status(400).json({ error: 'Valid lifecycleState is required.' });
  }
  const existing = IncidentService.getIncidentById(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Incident not found.' });
  if (!canAccessIncident(req.user, existing)) {
    return res.status(403).json({ error: 'Forbidden: Incident is outside your organisational scope.' });
  }

  const validUrgency: IncidentUrgency | undefined = ['critical', 'high', 'medium', 'low'].includes(urgency)
    ? urgency
    : undefined;

  try {
    const updated = IncidentService.transitionLifecycleState(existing.id, lifecycleState as IncidentLifecycleState, req.user.id, {
      actorName: req.user.name,
      actorRole: req.user.role,
      notes: typeof notes === 'string' ? notes : undefined,
      urgency: validUrgency
    });
    const socketManager = req.app.get('socketManager');
    broadcastIncidentToHierarchy(socketManager, updated);
    emitScopedEvent(
      socketManager,
      'timeline:updated',
      { districtId: updated.districtId, cityId: updated.cityId, policeStationId: updated.policeStationId },
      { incidentId: updated.id }
    );
    res.json({ success: true, incident: updated });
  } catch (error) {
    return handleApiError(res, error, 'Failed to transition incident lifecycle state.');
  }
});

// POST /api/incidents/:id/verify — Operator/dispatcher human verification workflow
router.post('/incidents/:id/verify', authenticateJWT, requirePermission('incidents:verify'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const allowedActions: IncidentVerificationAction[] = [
    'mark_verified',
    'mark_confirmed',
    'mark_unable_to_verify',
    'mark_accidental_cancelled',
    'manual_correction',
    'call_attempt',
    'mark_safe'
  ];
  const { action, notes, correctedTitle, correctedDescription, correctedUrgency, correctedLat, correctedLng } =
    req.body || {};
  if (!allowedActions.includes(action)) {
    return res.status(400).json({ error: 'Valid verification action is required.' });
  }

  const existing = IncidentService.getIncidentById(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Incident not found.' });
  if (!canAccessIncident(req.user, existing)) {
    return res.status(403).json({ error: 'Forbidden: Incident is outside your organisational scope.' });
  }

  try {
    const result = IncidentService.recordOperatorVerification(
      existing.id,
      {
        action,
        notes,
        correctedTitle,
        correctedDescription,
        correctedUrgency,
        correctedLat,
        correctedLng
      },
      req.user.id,
      req.user.name,
      req.user.role
    );
    const socketManager = req.app.get('socketManager');
    emitScopedEvent(
      socketManager,
      'verification:updated',
      {
        districtId: result.incident.districtId,
        cityId: result.incident.cityId,
        policeStationId: result.incident.policeStationId
      },
      { incidentId: result.incident.id, verification: result.verification, incident: result.incident }
    );
    broadcastIncidentToHierarchy(socketManager, result.incident);
    res.json({ success: true, ...result });
  } catch (error) {
    return handleApiError(res, error, 'Failed to record operator verification.');
  }
});

// GET /api/incidents/:id/assignments
router.get('/incidents/:id/assignments', authenticateJWT, requirePermission('incidents:view'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const existing = IncidentService.getIncidentById(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Incident not found.' });
  if (!canAccessIncident(req.user, existing)) {
    return res.status(403).json({ error: 'Forbidden: Incident is outside your organisational scope.' });
  }
  res.json(DispatchService.getAssignmentsForIncident(existing.id));
});

function validateAssigneeInScope(
  user: NonNullable<AuthenticatedRequest['user']>,
  assigneeType: AssignmentType,
  assigneeId: string
): { ok: true } | { ok: false; status: number; error: string } {
  const cleanId = assigneeId.trim();
  if (assigneeType === 'officer') {
    const targetUser = db
      .prepare('SELECT id, district_id as districtId, city_id as cityId, police_station_id as policeStationId FROM users WHERE id = ?')
      .get(cleanId) as { id: string; districtId: string; cityId?: string | null; policeStationId?: string | null } | undefined;
    if (!targetUser) return { ok: false, status: 404, error: 'Target officer not found.' };
    if (user.role !== 'state_admin' && targetUser.districtId !== user.districtId) {
      return { ok: false, status: 403, error: 'Forbidden: Cannot assign an officer from another district.' };
    }
    if (isCityRole(user.role) && targetUser.cityId !== user.cityId) {
      return { ok: false, status: 403, error: 'Forbidden: Cannot assign an officer from another city/jurisdiction.' };
    }
    if (user.role === 'station_commander' && targetUser.policeStationId !== user.policeStationId) {
      return { ok: false, status: 403, error: 'Forbidden: Station Commander can only assign officers from their station.' };
    }
    return { ok: true };
  }

  if (assigneeType === 'station') {
    const targetStation = db
      .prepare('SELECT id, district_id as districtId, city_id as cityId FROM police_stations WHERE id = ?')
      .get(cleanId) as { id: string; districtId: string; cityId?: string | null } | undefined;
    if (!targetStation) return { ok: false, status: 404, error: 'Target station not found.' };
    if (user.role !== 'state_admin' && targetStation.districtId !== user.districtId) {
      return { ok: false, status: 403, error: 'Forbidden: Cannot assign a station from another district.' };
    }
    if (isCityRole(user.role) && targetStation.cityId !== user.cityId) {
      return { ok: false, status: 403, error: 'Forbidden: Cannot assign a station outside your city/jurisdiction.' };
    }
    if (user.role === 'station_commander' && targetStation.id !== user.policeStationId) {
      return { ok: false, status: 403, error: 'Forbidden: Station Commander cannot assign another station.' };
    }
    return { ok: true };
  }

  if (assigneeType === 'team') {
    const targetTeam = db
      .prepare('SELECT id, district_id as districtId, city_id as cityId FROM teams WHERE id = ?')
      .get(cleanId) as { id: string; districtId: string; cityId?: string | null } | undefined;
    if (!targetTeam) return { ok: false, status: 404, error: 'Target team not found.' };
    if (user.role !== 'state_admin' && targetTeam.districtId !== user.districtId) {
      return { ok: false, status: 403, error: 'Forbidden: Cannot assign a team from another district.' };
    }
    if (isCityRole(user.role) && targetTeam.cityId && targetTeam.cityId !== user.cityId) {
      return { ok: false, status: 403, error: 'Forbidden: Cannot assign a team outside your city/jurisdiction.' };
    }
    if (user.role === 'station_commander' && targetTeam.cityId && user.cityId && targetTeam.cityId !== user.cityId) {
      return { ok: false, status: 403, error: 'Forbidden: Cannot assign a team outside your station jurisdiction.' };
    }
    return { ok: true };
  }

  const targetFacility = db
    .prepare('SELECT id, district_id as districtId, city_id as cityId, police_station_id as policeStationId FROM facilities WHERE id = ?')
    .get(cleanId) as { id: string; districtId: string; cityId?: string | null; policeStationId?: string | null } | undefined;
  if (!targetFacility) return { ok: false, status: 404, error: 'Target response unit not found.' };
  if (user.role !== 'state_admin' && targetFacility.districtId !== user.districtId) {
    return { ok: false, status: 403, error: 'Forbidden: Cannot assign a unit from another district.' };
  }
  if (isCityRole(user.role) && targetFacility.cityId && targetFacility.cityId !== user.cityId) {
    return { ok: false, status: 403, error: 'Forbidden: Cannot assign a unit outside your city/jurisdiction.' };
  }
  if (user.role === 'station_commander' && targetFacility.policeStationId && targetFacility.policeStationId !== user.policeStationId) {
    return { ok: false, status: 403, error: 'Forbidden: Station Commander cannot assign a unit outside their station.' };
  }
  return { ok: true };
}

function emitOfficerAvailabilityChange(socketManager: any, officerId: string): void {
  if (!socketManager) return;
  const off = db
    .prepare(
      `SELECT id, status, last_heartbeat as lastHeartbeat, district_id as districtId,
              city_id as cityId, police_station_id as policeStationId
       FROM users WHERE id = ?`
    )
    .get(officerId) as
    | {
      id: string;
      status: string;
      lastHeartbeat: number | null;
      districtId: string;
      cityId?: string | null;
      policeStationId?: string | null;
    }
    | undefined;
  if (!off) return;
  emitScopedEvent(
    socketManager,
    'officer:status_change',
    {
      districtId: off.districtId,
      cityId: off.cityId,
      policeStationId: off.policeStationId,
      assigneeId: off.id
    },
    {
      userId: off.id,
      districtId: off.districtId,
      cityId: off.cityId || null,
      policeStationId: off.policeStationId || null,
      status: off.status,
      lastHeartbeat: off.lastHeartbeat
    }
  );
}

// POST /api/incidents/:id/assignments — Create dispatch assignment for an officer, team, station, or unit
router.post('/incidents/:id/assignments', authenticateJWT, requirePermission('incidents:dispatch'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { assigneeType, assigneeId, assigneeName, status, priority, notes, idempotencyKey, metadata } = req.body || {};
  const allowedTypes: AssignmentType[] = ['officer', 'team', 'station', 'unit'];
  if (!allowedTypes.includes(assigneeType) || !assigneeId || typeof assigneeId !== 'string' || !assigneeId.trim()) {
    return res.status(400).json({ error: 'Valid assigneeType (officer|team|station|unit) and assigneeId are required.' });
  }

  const existing = IncidentService.getIncidentById(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Incident not found.' });
  if (!canAccessIncident(req.user, existing)) {
    return res.status(403).json({ error: 'Forbidden: Incident is outside your organisational scope.' });
  }

  try {
    const scopeCheck = validateAssigneeInScope(req.user, assigneeType, assigneeId);
    if (!scopeCheck.ok) {
      return res.status(scopeCheck.status).json({ error: scopeCheck.error });
    }

    const assignment = DispatchService.createAssignment({
      incidentId: existing.id,
      assigneeType,
      assigneeId: assigneeId.trim(),
      assigneeName,
      assignedBy: req.user.id,
      assignedByName: req.user.name,
      assignedByRole: req.user.role,
      status: status === 'pending' ? 'pending' : 'assigned',
      priority,
      notes,
      allowCrossJurisdiction:
        Boolean(req.body?.crossJurisdictionSupport) &&
        (req.user.role === 'dispatcher' || req.user.role === 'state_admin'),
      idempotencyKey: typeof idempotencyKey === 'string' && idempotencyKey.trim() ? idempotencyKey.trim() : undefined,
      metadata
    });

    const updatedIncident = IncidentService.getIncidentById(existing.id) || existing;
    const socketManager = req.app.get('socketManager');
    emitScopedEvent(
      socketManager,
      'assignment:created',
      {
        districtId: assignment.districtId,
        cityId: assignment.cityId,
        policeStationId: assignment.policeStationId,
        assigneeId: assignment.assigneeType === 'officer' ? assignment.assigneeId : null,
        teamId: assignment.assigneeType === 'team' ? assignment.assigneeId : null
      },
      { assignment, incident: updatedIncident }
    );
    emitScopedEvent(
      socketManager,
      'timeline:updated',
      {
        districtId: assignment.districtId,
        cityId: assignment.cityId,
        policeStationId: assignment.policeStationId
      },
      { incidentId: assignment.incidentId }
    );
    if (assignment.assigneeType === 'officer') {
      emitOfficerAvailabilityChange(socketManager, assignment.assigneeId);
    }
    broadcastIncidentToHierarchy(socketManager, updatedIncident);
    res.status(201).json({ success: true, assignment, incident: updatedIncident });
  } catch (error) {
    return handleApiError(res, error, 'Failed to create dispatch assignment.');
  }
});

// GET /api/assignments — List assignments strictly scoped by user role/hierarchy
router.get('/assignments', authenticateJWT, requirePermission('incidents:view'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    const validStatuses = Object.keys(ASSIGNMENT_TRANSITIONS);
    const statusFilter =
      typeof req.query.status === 'string' && validStatuses.includes(req.query.status)
        ? (req.query.status as AssignmentStatus)
        : undefined;
    const requestedAssignee =
      typeof req.query.assigneeId === 'string' && req.query.assigneeId.trim()
        ? req.query.assigneeId.trim()
        : undefined;
    const filters = {
      districtId: scope.districtId,
      cityId: scope.cityId ?? undefined,
      policeStationId: req.user.role === 'officer' ? undefined : scope.policeStationId ?? undefined,
      assigneeId: req.user.role === 'officer' ? req.user.id : requestedAssignee,
      assigneeTeamId: req.user.role === 'officer' ? req.user.teamId || null : undefined,
      status: statusFilter,
      limit: req.query.limit ? Number(req.query.limit) : undefined
    };

    const assignments =
      req.query.enriched === 'true'
        ? DispatchService.listAssignmentsEnriched(filters)
        : DispatchService.listAssignments(filters);
    res.json(assignments);
  } catch (error) {
    return handleApiError(res, error, 'Failed to list dispatch assignments.');
  }
});

// GET /api/assignments/:id — Single mission workspace view with incident timeline & mission evidence
router.get('/assignments/:id', authenticateJWT, requirePermission('incidents:view'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const assignment = DispatchService.getAssignmentEnrichedById(req.params.id) as any;
    if (!assignment) {
      return res.status(404).json({ error: 'Dispatch assignment not found.' });
    }

    const parentIncident = IncidentService.getIncidentById(assignment.incidentId);
    const isOfficerOwner =
      req.user.role === 'officer' &&
      ((assignment.assigneeType === 'officer' && assignment.assigneeId === req.user.id) ||
        (assignment.assigneeType === 'team' && Boolean(req.user.teamId) && assignment.assigneeId === req.user.teamId));
    const isSupervisorInScope =
      req.user.role !== 'officer' &&
      (parentIncident ? canAccessIncident(req.user, parentIncident) : canAccessScopedEntity(req.user, assignment));

    if (!isOfficerOwner && !isSupervisorInScope) {
      return res.status(403).json({ error: 'Forbidden: Assignment is outside your authority or scope.' });
    }

    const timeline = IncidentService.getIncidentTimeline(assignment.incidentId);
    const evidenceRows = db
      .prepare(
        `SELECT e.id, e.officer_id as officerId, u.name as officerName, e.incident_id as incidentId,
                e.assignment_id as assignmentId, e.description, e.file_path as filePath, e.hash,
                e.hash_verified as hashVerified, e.location_lat as locationLat, e.location_lng as locationLng, e.timestamp
         FROM evidence e
         LEFT JOIN users u ON e.officer_id = u.id
         WHERE (e.assignment_id = ? OR e.incident_id = ?) AND e.district_id = ?
         ORDER BY e.timestamp DESC`
      )
      .all(assignment.id, assignment.incidentId, assignment.districtId) as any[];

    res.json({
      assignment,
      incident: parentIncident,
      timeline,
      evidence: evidenceRows.map(ev => ({
        ...ev,
        hashVerified: ev.hashVerified === 1,
        previewDataUri:
          typeof ev.filePath === 'string' &&
            (ev.filePath.startsWith('data:image/') || ev.filePath.startsWith('data:audio/'))
            ? ev.filePath
            : null
      }))
    });
  } catch (error) {
    return handleApiError(res, error, 'Failed to load dispatch assignment details.');
  }
});

// POST /api/assignments/:id/reassign — Controlled cancellation of old assignment + replacement creation
router.post('/assignments/:id/reassign', authenticateJWT, requirePermission('incidents:dispatch'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { assigneeType, assigneeId, reason, notes } = req.body || {};
  const allowedTypes: AssignmentType[] = ['officer', 'team', 'station', 'unit'];
  if (!allowedTypes.includes(assigneeType) || !assigneeId || typeof assigneeId !== 'string' || !assigneeId.trim()) {
    return res.status(400).json({ error: 'Valid assigneeType (officer|team|station|unit) and assigneeId are required.' });
  }

  const existing = DispatchService.getAssignmentById(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Dispatch assignment not found.' });

  const parentIncident = IncidentService.getIncidentById(existing.incidentId);
  if (parentIncident ? !canAccessIncident(req.user, parentIncident) : !canAccessScopedEntity(req.user, existing)) {
    return res.status(403).json({ error: 'Forbidden: Assignment is outside your organisational scope.' });
  }

  try {
    const scopeCheck = validateAssigneeInScope(req.user, assigneeType, assigneeId);
    if (!scopeCheck.ok) {
      return res.status(scopeCheck.status).json({ error: scopeCheck.error });
    }

    const { cancelledAssignment, newAssignment } = DispatchService.reassignAssignment(
      existing.id,
      assigneeType,
      assigneeId.trim(),
      req.user.id,
      {
        actorName: req.user.name,
        actorRole: req.user.role,
        reason: typeof reason === 'string' ? reason : undefined,
        notes: typeof notes === 'string' ? notes : undefined
      }
    );

    const refreshedIncident = IncidentService.getIncidentById(existing.incidentId) || parentIncident;
    const socketManager = req.app.get('socketManager');

    emitScopedEvent(
      socketManager,
      'assignment:updated',
      {
        districtId: cancelledAssignment.districtId,
        cityId: cancelledAssignment.cityId,
        policeStationId: cancelledAssignment.policeStationId,
        assigneeId: cancelledAssignment.assigneeType === 'officer' ? cancelledAssignment.assigneeId : null,
        teamId: cancelledAssignment.assigneeType === 'team' ? cancelledAssignment.assigneeId : null
      },
      { assignment: cancelledAssignment, incident: refreshedIncident }
    );
    emitScopedEvent(
      socketManager,
      'assignment:created',
      {
        districtId: newAssignment.districtId,
        cityId: newAssignment.cityId,
        policeStationId: newAssignment.policeStationId,
        assigneeId: newAssignment.assigneeType === 'officer' ? newAssignment.assigneeId : null,
        teamId: newAssignment.assigneeType === 'team' ? newAssignment.assigneeId : null
      },
      { assignment: newAssignment, incident: refreshedIncident }
    );
    emitScopedEvent(
      socketManager,
      'timeline:updated',
      {
        districtId: newAssignment.districtId,
        cityId: newAssignment.cityId,
        policeStationId: newAssignment.policeStationId
      },
      { incidentId: newAssignment.incidentId }
    );

    if (cancelledAssignment.assigneeType === 'officer') {
      emitOfficerAvailabilityChange(socketManager, cancelledAssignment.assigneeId);
    }
    if (newAssignment.assigneeType === 'officer') {
      emitOfficerAvailabilityChange(socketManager, newAssignment.assigneeId);
    }
    if (refreshedIncident) {
      broadcastIncidentToHierarchy(socketManager, refreshedIncident);
    }

    res.json({
      success: true,
      cancelledAssignment,
      assignment: newAssignment,
      incident: refreshedIncident
    });
  } catch (error) {
    return handleApiError(res, error, 'Failed to reassign dispatch assignment.');
  }
});

// POST /api/assignments/:id/status — Update assignment operational lifecycle independently
router.post('/assignments/:id/status', authenticateJWT, requirePermission('incidents:update_progress'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { status, notes, expectedUpdatedAt, idempotencyKey } = req.body || {};
  if (!status || !(status in ASSIGNMENT_TRANSITIONS)) {
    return res.status(400).json({ error: 'Valid assignment status is required.' });
  }

  const existing = DispatchService.getAssignmentById(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Dispatch assignment not found.' });

  const parentIncident = IncidentService.getIncidentById(existing.incidentId);
  const canOfficerTouchOwnAssignment =
    req.user.role === 'officer' &&
    ((existing.assigneeType === 'officer' && existing.assigneeId === req.user.id) ||
      (existing.assigneeType === 'team' && Boolean(req.user.teamId) && existing.assigneeId === req.user.teamId));
  const canSupervisorTouch =
    req.user.role !== 'officer' &&
    (parentIncident ? canAccessIncident(req.user, parentIncident) : canAccessScopedEntity(req.user, existing));

  if (!canOfficerTouchOwnAssignment && !canSupervisorTouch) {
    return res.status(403).json({ error: 'Forbidden: Assignment is outside your authority or scope.' });
  }

  try {
    const parsedExpectedUpdatedAt =
      typeof expectedUpdatedAt === 'number' && Number.isFinite(expectedUpdatedAt) ? expectedUpdatedAt : undefined;
    const updated = DispatchService.updateAssignmentStatus(existing.id, status as AssignmentStatus, req.user.id, {
      actorName: req.user.name,
      actorRole: req.user.role,
      notes: typeof notes === 'string' ? notes : undefined,
      expectedUpdatedAt: parsedExpectedUpdatedAt,
      idempotencyKey: typeof idempotencyKey === 'string' && idempotencyKey.trim() ? idempotencyKey.trim() : undefined
    });
    const refreshedIncident = IncidentService.getIncidentById(updated.incidentId);
    const socketManager = req.app.get('socketManager');
    emitScopedEvent(
      socketManager,
      'assignment:updated',
      {
        districtId: updated.districtId,
        cityId: updated.cityId,
        policeStationId: updated.policeStationId,
        assigneeId: updated.assigneeType === 'officer' ? updated.assigneeId : null,
        teamId: updated.assigneeType === 'team' ? updated.assigneeId : null
      },
      { assignment: updated, incident: refreshedIncident }
    );
    emitScopedEvent(
      socketManager,
      'timeline:updated',
      {
        districtId: updated.districtId,
        cityId: updated.cityId,
        policeStationId: updated.policeStationId
      },
      { incidentId: updated.incidentId }
    );
    if (updated.assigneeType === 'officer') {
      emitOfficerAvailabilityChange(socketManager, updated.assigneeId);
    }
    if (refreshedIncident) {
      broadcastIncidentToHierarchy(socketManager, refreshedIncident);
    }
    res.json({ success: true, assignment: updated, incident: refreshedIncident });
  } catch (error) {
    return handleApiError(res, error, 'Failed to update assignment status.');
  }
});

// POST /api/assignments/:id/notes — Append field or operational note on an active assignment
router.post('/assignments/:id/notes', authenticateJWT, requirePermission('incidents:update_progress'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { note, idempotencyKey } = req.body || {};
  if (!note || typeof note !== 'string' || !note.trim()) {
    return res.status(400).json({ error: 'Operational field note is required.' });
  }

  const existing = DispatchService.getAssignmentById(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Dispatch assignment not found.' });

  const parentIncident = IncidentService.getIncidentById(existing.incidentId);
  const canOfficerTouchOwnAssignment =
    req.user.role === 'officer' &&
    ((existing.assigneeType === 'officer' && existing.assigneeId === req.user.id) ||
      (existing.assigneeType === 'team' && Boolean(req.user.teamId) && existing.assigneeId === req.user.teamId));
  const canSupervisorTouch =
    req.user.role !== 'officer' &&
    (parentIncident ? canAccessIncident(req.user, parentIncident) : canAccessScopedEntity(req.user, existing));

  if (!canOfficerTouchOwnAssignment && !canSupervisorTouch) {
    return res.status(403).json({ error: 'Forbidden: Assignment is outside your authority or scope.' });
  }

  try {
    const updated = DispatchService.addAssignmentNote(existing.id, req.user.id, note, {
      actorName: req.user.name,
      actorRole: req.user.role,
      idempotencyKey: typeof idempotencyKey === 'string' && idempotencyKey.trim() ? idempotencyKey.trim() : undefined
    });
    const refreshedIncident = IncidentService.getIncidentById(updated.incidentId);
    const socketManager = req.app.get('socketManager');
    emitScopedEvent(
      socketManager,
      'assignment:updated',
      {
        districtId: updated.districtId,
        cityId: updated.cityId,
        policeStationId: updated.policeStationId,
        assigneeId: updated.assigneeType === 'officer' ? updated.assigneeId : null,
        teamId: updated.assigneeType === 'team' ? updated.assigneeId : null
      },
      { assignment: updated, incident: refreshedIncident }
    );
    emitScopedEvent(
      socketManager,
      'timeline:updated',
      {
        districtId: updated.districtId,
        cityId: updated.cityId,
        policeStationId: updated.policeStationId
      },
      { incidentId: updated.incidentId }
    );
    res.json({ success: true, assignment: updated, incident: refreshedIncident });
  } catch (error) {
    return handleApiError(res, error, 'Failed to add assignment note.');
  }
});

// =========================================================================
// PROMPT 09: CITY ESCALATION, ANALYTICS, HISTORY EXPORT & ADMINISTRATION
// =========================================================================

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

// GET /api/city/escalations — Scoped escalation queue & grounded attention candidates
router.get('/city/escalations', authenticateJWT, requireRole('city_commander', 'city_dispatcher', 'dispatcher', 'state_admin'), requirePermission('incidents:view'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    if (isCityRole(req.user.role) && !scope.cityId) {
      return res.status(403).json({ error: 'Forbidden: Missing operational city assignment.' });
    }
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : undefined;
    const categoryFilter = typeof req.query.category === 'string' ? req.query.category : undefined;
    const incidentId = typeof req.query.incidentId === 'string' ? req.query.incidentId.trim() : undefined;

    const escalations = EscalationService.listEscalations(
      { districtId: scope.districtId, cityId: scope.cityId, policeStationId: scope.policeStationId },
      { status: statusFilter, category: categoryFilter, incidentId }
    );
    const attention = EscalationService.getAttentionCandidates({
      districtId: scope.districtId,
      cityId: scope.cityId,
      policeStationId: scope.policeStationId
    });
    const cityProfile = scope.cityId ? StationDirectoryService.getCityById(scope.cityId) : null;

    res.json({
      escalations,
      attentionCandidates: attention.items,
      thresholdPolicy: attention.thresholdPolicy,
      parentAuthority: cityProfile
        ? {
          districtId: cityProfile.districtId,
          districtName: cityProfile.districtName || cityProfile.districtId,
          cityStatus: cityProfile.status
        }
        : { districtId: scope.districtId, districtName: scope.districtId, cityStatus: 'active' }
    });
  } catch (error) {
    return handleApiError(res, error, 'Failed to load city escalations.');
  }
});

// POST /api/city/escalations — Authoritative City -> Parent District escalation (preserves City incident)
router.post('/city/escalations', authenticateJWT, requireRole('city_commander', 'city_dispatcher', 'dispatcher', 'state_admin'), requirePermission('incidents:manage_status'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  if (req.user.role === 'officer') {
    return res.status(403).json({ error: 'Forbidden: Field officers cannot submit jurisdiction escalations.' });
  }
  const { incidentId, category, reason, supportingNotes, relatedIncidentIds } = req.body || {};
  if (!incidentId || typeof incidentId !== 'string') {
    return res.status(400).json({ error: 'Valid incidentId is required.' });
  }

  try {
    const scope = resolveRequestScope(req);
    if (isCityRole(req.user.role) && !scope.cityId) {
      return res.status(403).json({ error: 'Forbidden: Missing operational city assignment.' });
    }
    const existingIncident = IncidentService.getIncidentById(incidentId.trim());
    if (!existingIncident) {
      return res.status(404).json({ error: 'Incident not found.' });
    }
    if (!canAccessIncident(req.user, existingIncident)) {
      return res.status(403).json({ error: 'Forbidden: Incident is outside your organisational scope.' });
    }

    const escalation = EscalationService.submitEscalation({
      incidentId: existingIncident.id,
      actorId: req.user.id,
      actorName: req.user.name,
      actorRole: req.user.role,
      authoritativeCityId: scope.cityId || null,
      category: category as EscalationCategory,
      reason: typeof reason === 'string' ? reason : '',
      supportingNotes: typeof supportingNotes === 'string' ? supportingNotes : undefined,
      relatedIncidentIds: Array.isArray(relatedIncidentIds) ? relatedIncidentIds : undefined,
      ipAddress: req.ip || null
    });

    const refreshedIncident = IncidentService.getIncidentById(existingIncident.id) || existingIncident;
    const socketManager = req.app.get('socketManager');
    emitScopedEvent(
      socketManager,
      'escalation:created',
      {
        districtId: escalation.districtId,
        cityId: escalation.cityId,
        policeStationId: escalation.policeStationId
      },
      { escalation, incident: refreshedIncident }
    );
    emitScopedEvent(
      socketManager,
      'timeline:updated',
      {
        districtId: escalation.districtId,
        cityId: escalation.cityId,
        policeStationId: escalation.policeStationId
      },
      { incidentId: escalation.incidentId }
    );
    broadcastIncidentToHierarchy(socketManager, refreshedIncident, { emitEscalated: true });
    res.status(201).json({ success: true, escalation, incident: refreshedIncident });
  } catch (error) {
    return handleApiError(res, error, 'Failed to submit escalation.');
  }
});

// POST /api/city/escalations/decisions — Record operator dismissal or deferral of an automated attention flag
router.post('/city/escalations/decisions', authenticateJWT, requireRole('city_commander', 'city_dispatcher', 'dispatcher', 'state_admin'), requirePermission('incidents:manage_status'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { incidentId, indicatorCode, decision, reason, deferMinutes } = req.body || {};
  if (!incidentId || !indicatorCode || (decision !== 'dismissed' && decision !== 'deferred')) {
    return res.status(400).json({ error: 'incidentId, indicatorCode, and decision (dismissed|deferred) are required.' });
  }

  try {
    const scope = resolveRequestScope(req);
    const cityId = scope.cityId;
    if (!cityId) {
      return res.status(400).json({ error: 'Authoritative city context required for attention decisions.' });
    }
    const inc = IncidentService.getIncidentById(String(incidentId).trim());
    if (!inc) return res.status(404).json({ error: 'Incident not found.' });
    if (!canAccessIncident(req.user, inc)) {
      return res.status(403).json({ error: 'Forbidden: Incident is outside your scope.' });
    }

    const record = EscalationService.recordAttentionDecision({
      incidentId: inc.id,
      cityId,
      indicatorCode: String(indicatorCode).trim(),
      decision,
      reason: typeof reason === 'string' ? reason : '',
      actorId: req.user.id,
      actorName: req.user.name,
      actorRole: req.user.role,
      deferMinutes: typeof deferMinutes === 'number' ? deferMinutes : undefined,
      ipAddress: req.ip || null
    });

    const socketManager = req.app.get('socketManager');
    emitScopedEvent(
      socketManager,
      'timeline:updated',
      { districtId: scope.districtId, cityId, policeStationId: inc.policeStationId },
      { incidentId: inc.id }
    );
    res.status(201).json({ success: true, decision: record });
  } catch (error) {
    return handleApiError(res, error, 'Failed to record attention decision.');
  }
});

// POST /api/escalations/:id/respond — Receiving authority (District Dispatcher / State Admin ONLY) updates escalation
router.post('/escalations/:id/respond', authenticateJWT, requireRole('dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { action, responseText, infoRequest } = req.body || {};
  const allowedActions = [
    'acknowledge',
    'under_review',
    'request_info',
    'approve_assistance',
    'decline_assistance',
    'provide_assistance',
    'resolve',
    'close'
  ];
  if (!action || !allowedActions.includes(action)) {
    return res.status(400).json({ error: 'Valid District escalation response action is required.' });
  }

  try {
    const updated = EscalationService.respondToEscalation(
      req.params.id,
      {
        id: req.user.id,
        name: req.user.name,
        role: req.user.role,
        districtId: req.user.districtId
      },
      action,
      {
        responseText: typeof responseText === 'string' ? responseText : undefined,
        infoRequest: typeof infoRequest === 'string' ? infoRequest : undefined
      },
      req.ip || null
    );
    const socketManager = req.app.get('socketManager');
    emitScopedEvent(
      socketManager,
      'escalation:updated',
      {
        districtId: updated.districtId,
        cityId: updated.cityId,
        policeStationId: updated.policeStationId
      },
      { escalation: updated }
    );
    emitScopedEvent(
      socketManager,
      'timeline:updated',
      {
        districtId: updated.districtId,
        cityId: updated.cityId,
        policeStationId: updated.policeStationId
      },
      { incidentId: updated.incidentId }
    );
    res.json({ success: true, escalation: updated });
  } catch (error) {
    return handleApiError(res, error, 'Failed to update escalation status.');
  }
});

// POST /api/escalations/:id/provide-info — City operator submits requested supporting details
router.post('/escalations/:id/provide-info', authenticateJWT, requirePermission('incidents:manage_status'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { infoText } = req.body || {};
  try {
    const scope = resolveRequestScope(req);
    const updated = EscalationService.provideAdditionalInfo(
      req.params.id,
      {
        id: req.user.id,
        name: req.user.name,
        role: req.user.role,
        cityId: scope.cityId,
        districtId: scope.districtId
      },
      typeof infoText === 'string' ? infoText : '',
      req.ip || null
    );
    const socketManager = req.app.get('socketManager');
    emitScopedEvent(
      socketManager,
      'escalation:updated',
      {
        districtId: updated.districtId,
        cityId: updated.cityId,
        policeStationId: updated.policeStationId
      },
      { escalation: updated }
    );
    emitScopedEvent(
      socketManager,
      'timeline:updated',
      {
        districtId: updated.districtId,
        cityId: updated.cityId,
        policeStationId: updated.policeStationId
      },
      { incidentId: updated.incidentId }
    );
    res.json({ success: true, escalation: updated });
  } catch (error) {
    return handleApiError(res, error, 'Failed to submit escalation additional information.');
  }
});

// GET /api/city/analytics — Server-derived operational & timestamp metrics
router.get('/city/analytics', authenticateJWT, requireRole('city_commander', 'city_dispatcher', 'dispatcher', 'state_admin'), requirePermission('incidents:view'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    if (isCityRole(req.user.role) && !scope.cityId) {
      return res.status(403).json({ error: 'Forbidden: Missing operational city assignment.' });
    }
    const analytics = AnalyticsService.getCityAnalytics(
      { districtId: scope.districtId, cityId: scope.cityId, policeStationId: scope.policeStationId },
      {
        fromTs: req.query.fromTs ? Number(req.query.fromTs) : undefined,
        toTs: req.query.toTs ? Number(req.query.toTs) : undefined,
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        urgency: typeof req.query.urgency === 'string' ? req.query.urgency : undefined,
        policeStationId:
          !scope.policeStationId && typeof req.query.policeStationId === 'string'
            ? req.query.policeStationId
            : undefined
      }
    );
    res.json(analytics);
  } catch (error) {
    return handleApiError(res, error, 'Failed to compute city analytics.');
  }
});

// GET /api/city/history/export — Scoped & permission-checked historical incident export (CSV or printable JSON)
router.get('/city/history/export', authenticateJWT, requireRole('city_commander', 'city_dispatcher', 'dispatcher', 'state_admin'), requirePermission('incidents:view'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  if (req.user.role === 'officer') {
    return res.status(403).json({ error: 'Forbidden: Field officers cannot export city-wide incident histories.' });
  }
  try {
    const scope = resolveRequestScope(req);
    if (isCityRole(req.user.role) && !scope.cityId) {
      return res.status(403).json({ error: 'Forbidden: Missing operational city assignment.' });
    }
    const format = req.query.format === 'csv' ? 'csv' : 'json';
    const stationFilter =
      scope.policeStationId
        ? scope.policeStationId
        : typeof req.query.policeStationId === 'string' && req.query.policeStationId.trim()
          ? req.query.policeStationId.trim()
          : undefined;

    const result = IncidentService.queryIncidents({
      districtId: scope.districtId,
      cityId: scope.cityId ?? undefined,
      policeStationId: scope.policeStationId ?? undefined,
      view: typeof req.query.view === 'string' ? (req.query.view as any) : 'all',
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      urgency: typeof req.query.urgency === 'string' ? req.query.urgency : undefined,
      lifecycleState: typeof req.query.lifecycleState === 'string' ? req.query.lifecycleState : undefined,
      verification: typeof req.query.verification === 'string' ? req.query.verification : undefined,
      stationFilterId: stationFilter,
      assignmentStatus: typeof req.query.assignmentStatus === 'string' ? req.query.assignmentStatus : undefined,
      escalationStatus: typeof req.query.escalationStatus === 'string' ? req.query.escalationStatus : undefined,
      resolutionState: typeof req.query.resolutionState === 'string' ? req.query.resolutionState : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      fromTs: req.query.fromTs ? Number(req.query.fromTs) : undefined,
      toTs: req.query.toTs ? Number(req.query.toTs) : undefined,
      sort: req.query.sort === 'urgency' || req.query.sort === 'updated' ? req.query.sort : 'newest',
      maxExportRows: 1000
    });

    const generatedAt = Date.now();
    const cityProfile = scope.cityId ? StationDirectoryService.getCityById(scope.cityId) : null;
    const sanitizedItems = (result.items as any[]).map(item => ({
      referenceNumber: item.referenceNumber,
      incidentId: item.id,
      title: item.title,
      category: item.category || 'uncategorized',
      urgency: item.urgency,
      confidence: item.confidence,
      lifecycleState: item.lifecycleState,
      policeStationName: item.policeStationName || 'Unmapped / City HQ',
      locationLat: item.locationLat ?? null,
      locationLng: item.locationLng ?? null,
      createdAt: item.timestamp,
      acknowledgedAt: item.operatorAcknowledgedAt ?? null,
      resolvedAt: item.resolvedAt ?? null,
      closedAt: item.closedAt ?? null,
      mergedIntoIncidentId: item.mergedIntoIncidentId ?? null,
      assignmentCount: item.assignmentCount ?? 0,
      completedAssignmentCount: item.completedAssignmentCount ?? 0,
      escalationCount: item.escalationCount ?? 0,
      latestEscalationStatus: item.latestEscalationStatus ?? null
    }));

    AuditService.log(
      req.user.id,
      `Exported ${sanitizedItems.length} historical incident records (${format.toUpperCase()}) for ${cityProfile?.name || scope.districtId}`,
      req.ip || null,
      scope.districtId,
      { cityId: scope.cityId, category: 'export', targetId: scope.cityId || scope.districtId }
    );

    if (format === 'csv') {
      const headerMeta = [
        `# HERO Operational History Export`,
        `# Jurisdiction: ${cityProfile?.name || scope.districtId} (${scope.cityId || scope.districtId})`,
        `# Exported By: ${req.user.name} (${req.user.role})`,
        `# Generated At: ${new Date(generatedAt).toISOString()}`,
        `# Total Records: ${sanitizedItems.length}`
      ];
      const columns = [
        'Reference Number',
        'Incident ID',
        'Title',
        'Category',
        'Urgency',
        'Verification Confidence',
        'Lifecycle State',
        'Police Station',
        'Latitude',
        'Longitude',
        'Created At (ISO)',
        'Operator Acknowledged At (ISO)',
        'Resolved At (ISO)',
        'Closed At (ISO)',
        'Merged Into Incident ID',
        'Total Assignments',
        'Completed Assignments',
        'Escalation Count',
        'Latest Escalation Status'
      ];
      const lines = [
        ...headerMeta,
        columns.map(escapeCsvCell).join(','),
        ...sanitizedItems.map(r =>
          [
            r.referenceNumber,
            r.incidentId,
            r.title,
            r.category,
            r.urgency,
            r.confidence,
            r.lifecycleState,
            r.policeStationName,
            r.locationLat,
            r.locationLng,
            r.createdAt ? new Date(r.createdAt).toISOString() : '',
            r.acknowledgedAt ? new Date(r.acknowledgedAt).toISOString() : '',
            r.resolvedAt ? new Date(r.resolvedAt).toISOString() : '',
            r.closedAt ? new Date(r.closedAt).toISOString() : '',
            r.mergedIntoIncidentId,
            r.assignmentCount,
            r.completedAssignmentCount,
            r.escalationCount,
            r.latestEscalationStatus
          ]
            .map(escapeCsvCell)
            .join(',')
        )
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="hero-city-history-${scope.cityId || scope.districtId}-${generatedAt}.csv"`
      );
      return res.send(lines.join('\r\n'));
    }

    res.json({
      generatedAt,
      jurisdiction: {
        districtId: scope.districtId,
        cityId: scope.cityId || null,
        cityName: cityProfile?.name || null
      },
      exportedBy: { id: req.user.id, name: req.user.name, role: req.user.role },
      totalMatched: result.total,
      returnedCount: sanitizedItems.length,
      items: sanitizedItems
    });
  } catch (error) {
    return handleApiError(res, error, 'Failed to export incident history.');
  }
});

// GET /api/city/settings — Authoritative Jurisdiction Profile, Stations, Operational Settings & Read-Only Higher Policies
router.get('/city/settings', authenticateJWT, requireRole('city_commander', 'city_dispatcher', 'dispatcher', 'state_admin'), requirePermission('dashboard:view'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    if (!scope.cityId) {
      return res.status(403).json({ error: 'Forbidden: Authoritative City assignment required.' });
    }
    const cityProfile = StationDirectoryService.getCityById(scope.cityId);
    if (!cityProfile) return res.status(404).json({ error: 'City record not found.' });

    const settings = EscalationService.getCitySettings(scope.cityId);
    const stations = StationDirectoryService.getStationsByCity(scope.cityId);
    const unmappedCountRow = db
      .prepare('SELECT COUNT(*) as c FROM police_stations WHERE district_id = ? AND city_id IS NULL')
      .get(cityProfile.districtId) as { c: number };

    res.json({
      city: cityProfile,
      stations,
      unmappedDistrictStationsCount: unmappedCountRow?.c || 0,
      settings,
      canEditSettings: req.user.role === 'city_commander' || req.user.role === 'dispatcher' || req.user.role === 'state_admin',
      inheritedEscalationPolicies: [
        {
          id: 'policy_parent_district',
          name: 'Parent Escalation Authority',
          value: `${cityProfile.districtName || cityProfile.districtId} (${cityProfile.districtId})`,
          source: 'Inherited from State/District Hierarchy',
          readOnly: true
        },
        {
          id: 'policy_manual_confirmation',
          name: 'City-to-District Escalation Authorization',
          value: 'Explicit human review required; escalation preserves active City incident & responders.',
          source: 'HERO State Operational Protocol',
          readOnly: true
        },
        {
          id: 'policy_safewalk_auto',
          name: 'SafeWalk Unstopped 3-Ping SOS Rule',
          value: 'Active (system-level SafeWalk safeguard)',
          source: 'System / State SOS Architecture (Read-Only)',
          readOnly: true
        }
      ]
    });
  } catch (error) {
    return handleApiError(res, error, 'Failed to load city settings.');
  }
});

// PATCH /api/city/settings — Update ONLY city-level operational configuration (blocks hierarchy/district overrides)
router.patch('/city/settings', authenticateJWT, requirePermission('users:manage'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  if (req.user.role === 'station_commander' || req.user.role === 'officer' || req.user.role === 'city_dispatcher') {
    return res.status(403).json({ error: 'Forbidden: Only City Commander or higher command can modify city operational settings.' });
  }

  const body = req.body || {};
  const forbiddenImmutableKeys = ['id', 'cityId', 'districtId', 'code', 'jurisdictionType', 'status', 'name'];
  for (const key of forbiddenImmutableKeys) {
    if (key in body && body[key] !== undefined) {
      return res.status(403).json({
        error: `Forbidden: Property '${key}' belongs to District/State hierarchy administration and cannot be changed by City Administration.`
      });
    }
  }

  try {
    const scope = resolveRequestScope(req);
    if (!scope.cityId) {
      return res.status(403).json({ error: 'Forbidden: Authoritative City assignment required.' });
    }
    const updated = EscalationService.updateCitySettings(
      scope.cityId,
      { id: req.user.id, name: req.user.name, role: req.user.role },
      {
        contactPhone: body.contactPhone,
        contactEmail: body.contactEmail,
        controlRoomLabel: body.controlRoomLabel,
        notifyCriticalSos: body.notifyCriticalSos,
        notifyEscalationUpdates: body.notifyEscalationUpdates,
        ackDelayThresholdMin: body.ackDelayThresholdMin,
        verificationDelayThresholdMin: body.verificationDelayThresholdMin,
        assignmentAckThresholdMin: body.assignmentAckThresholdMin,
        defaultHistoryWindowDays: body.defaultHistoryWindowDays,
        expectedUpdatedAt:
          typeof body.expectedUpdatedAt === 'number' && Number.isFinite(body.expectedUpdatedAt)
            ? body.expectedUpdatedAt
            : undefined
      },
      req.ip || null
    );
    const socketManager = req.app.get('socketManager');
    emitScopedEvent(
      socketManager,
      'city:settings_updated',
      { districtId: updated.districtId, cityId: updated.cityId },
      { settings: updated }
    );
    res.json({ success: true, settings: updated });
  } catch (error) {
    return handleApiError(res, error, 'Failed to update city settings.');
  }
});

// GET /api/city/users — Scoped user & role directory (never exposes PIN hashes or secrets)
router.get('/city/users', authenticateJWT, requireRole('city_commander', 'city_dispatcher', 'dispatcher', 'state_admin'), requirePermission('dashboard:view'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    if (!scope.cityId) {
      return res.status(403).json({ error: 'Forbidden: Authoritative City assignment required.' });
    }
    const users = db
      .prepare(`
        SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.status,
               COALESCE(u.account_active, 1) as accountActive,
               u.team_id as teamId, t.name as teamName,
               u.district_id as districtId, COALESCE(u.city_id, ps.city_id) as cityId,
               u.police_station_id as policeStationId, ps.name as policeStationName,
               u.last_heartbeat as lastHeartbeat
        FROM users u
        LEFT JOIN teams t ON u.team_id = t.id
        LEFT JOIN police_stations ps ON u.police_station_id = ps.id
        WHERE u.district_id = ? AND (u.city_id = ? OR ps.city_id = ?)
        ORDER BY CASE u.role
          WHEN 'city_commander' THEN 1
          WHEN 'city_dispatcher' THEN 2
          WHEN 'station_commander' THEN 3
          ELSE 4
        END ASC, u.name ASC
      `)
      .all(scope.districtId, scope.cityId, scope.cityId) as Array<any>;

    res.json({
      users: users.map(u => ({
        ...u,
        accountActive: Boolean(u.accountActive)
      })),
      canManageUsers: hasPermission(req.user.role, 'users:manage'),
      manageableRoles: (['city_dispatcher', 'station_commander', 'officer'] as UserRole[]).filter(r =>
        canManageTargetRole(req.user!.role, r)
      )
    });
  } catch (error) {
    return handleApiError(res, error, 'Failed to list city users.');
  }
});

// POST /api/city/users — Create eligible city-scoped user enforcing role hierarchy & station boundaries
router.post('/city/users', authenticateJWT, requirePermission('users:manage'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { badgeNumber, name, pin, role: reqRole, policeStationId: bodyStationId, teamId } = req.body || {};
  if (!badgeNumber || !name || typeof badgeNumber !== 'string' || typeof name !== 'string') {
    return res.status(400).json({ error: 'Valid badgeNumber and name are required.' });
  }

  try {
    const scope = resolveRequestScope(req);
    if (!scope.cityId) {
      return res.status(403).json({ error: 'Forbidden: Authoritative City assignment required.' });
    }
    const requestedRole: UserRole =
      typeof reqRole === 'string' && ALL_USER_ROLES.includes(reqRole as UserRole)
        ? (reqRole as UserRole)
        : 'officer';

    if (!canManageTargetRole(req.user.role, requestedRole)) {
      return res.status(403).json({
        error: `Forbidden: Role "${req.user.role}" cannot provision accounts with role "${requestedRole}".`
      });
    }

    let resolvedStationId: string | null =
      typeof bodyStationId === 'string' && bodyStationId.trim() ? bodyStationId.trim() : null;
    if (req.user.role === 'station_commander') {
      resolvedStationId = req.user.policeStationId || null;
    }

    if (resolvedStationId) {
      const st = db
        .prepare('SELECT id, district_id as districtId, city_id as cityId FROM police_stations WHERE id = ?')
        .get(resolvedStationId) as { id: string; districtId: string; cityId?: string | null } | undefined;
      if (!st || st.districtId !== scope.districtId || st.cityId !== scope.cityId) {
        return res.status(403).json({
          error: 'Forbidden: Target police station does not belong to your City/Jurisdiction.'
        });
      }
    }

    if (requestedRole === 'station_commander' && !resolvedStationId) {
      return res.status(400).json({ error: 'Valid policeStationId inside this city is required for station_commander.' });
    }

    if (teamId) {
      const tm = db
        .prepare('SELECT id, district_id as districtId, city_id as cityId FROM teams WHERE id = ?')
        .get(String(teamId).trim()) as { id: string; districtId: string; cityId?: string | null } | undefined;
      if (!tm || tm.districtId !== scope.districtId || (tm.cityId && tm.cityId !== scope.cityId)) {
        return res.status(403).json({ error: 'Forbidden: Target team belongs to another jurisdiction.' });
      }
    }

    const cleanBadge = badgeNumber.trim();
    const cleanName = name.trim();
    const effectivePin = typeof pin === 'string' && pin.trim().length >= 4 ? pin.trim() : 'police123';
    const pinHash = bcrypt.hashSync(effectivePin, 10);
    const id = `u_${crypto.randomUUID().slice(0, 8)}`;

    db.prepare(`
      INSERT INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, city_id, police_station_id, last_heartbeat, account_active)
      VALUES (?, ?, ?, ?, ?, 'Offline', 100, ?, ?, ?, ?, ?, 1)
    `).run(
      id,
      cleanBadge,
      pinHash,
      cleanName,
      requestedRole,
      teamId ? String(teamId).trim() : null,
      scope.districtId,
      scope.cityId,
      resolvedStationId,
      Date.now()
    );

    AuditService.log(
      req.user.id,
      `Provisioned city user ${cleanName} (${cleanBadge}) with role ${requestedRole} in ${scope.cityId}`,
      req.ip || null,
      scope.districtId,
      { cityId: scope.cityId, category: 'user_admin', targetId: id }
    );

    const createdUser = db
      .prepare(`
        SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.status,
               COALESCE(u.account_active, 1) as accountActive,
               u.team_id as teamId, t.name as teamName,
               u.district_id as districtId, u.city_id as cityId,
               u.police_station_id as policeStationId, ps.name as policeStationName
        FROM users u
        LEFT JOIN teams t ON u.team_id = t.id
        LEFT JOIN police_stations ps ON u.police_station_id = ps.id
        WHERE u.id = ?
      `)
      .get(id) as any;

    const socketManager = req.app.get('socketManager');
    emitScopedEvent(
      socketManager,
      'city:users_updated',
      { districtId: scope.districtId, cityId: scope.cityId },
      { userId: id }
    );

    res.status(201).json({
      success: true,
      user: { ...createdUser, accountActive: Boolean(createdUser.accountActive) }
    });
  } catch (error: any) {
    if (error?.message?.includes('UNIQUE')) {
      return res.status(409).json({ error: 'Badge/login ID already exists.' });
    }
    return handleApiError(res, error, 'Failed to provision city user.');
  }
});

// PATCH /api/city/users/:id — Controlled update of eligible city-scoped user details, role, or account activation
router.patch('/city/users/:id', authenticateJWT, requirePermission('users:manage'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const targetId = req.params.id;
  const body = req.body || {};

  try {
    const scope = resolveRequestScope(req);
    if (!scope.cityId) {
      return res.status(403).json({ error: 'Forbidden: Authoritative City assignment required.' });
    }

    if ('districtId' in body || 'cityId' in body) {
      return res.status(403).json({
        error: 'Forbidden: City administration cannot reassign district or city jurisdiction boundaries.'
      });
    }

    const target = db
      .prepare(`
        SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.district_id as districtId,
               COALESCE(u.city_id, ps.city_id) as cityId, u.police_station_id as policeStationId,
               u.team_id as teamId, COALESCE(u.account_active, 1) as accountActive
        FROM users u
        LEFT JOIN police_stations ps ON u.police_station_id = ps.id
        WHERE u.id = ?
      `)
      .get(targetId) as any;

    if (!target) return res.status(404).json({ error: 'Target user not found.' });
    if (target.districtId !== scope.districtId || target.cityId !== scope.cityId) {
      return res.status(403).json({ error: 'Forbidden: Target user belongs to another jurisdiction.' });
    }
    if (target.id === req.user.id) {
      return res.status(403).json({ error: 'Forbidden: Users cannot alter their own role or deactivate their own account.' });
    }
    if (!canManageTargetRole(req.user.role, target.role)) {
      return res.status(403).json({
        error: `Forbidden: Role "${req.user.role}" cannot modify accounts with role "${target.role}".`
      });
    }

    let nextRole: UserRole = target.role;
    if (typeof body.role === 'string' && body.role !== target.role) {
      if (!ALL_USER_ROLES.includes(body.role as UserRole) || !canManageTargetRole(req.user.role, body.role as UserRole)) {
        return res.status(403).json({
          error: `Forbidden: Role "${req.user.role}" cannot assign role "${body.role}".`
        });
      }
      nextRole = body.role as UserRole;
    }

    let nextStationId: string | null =
      body.policeStationId !== undefined
        ? body.policeStationId
          ? String(body.policeStationId).trim()
          : null
        : target.policeStationId;
    if (nextStationId) {
      const st = db
        .prepare('SELECT id, district_id as districtId, city_id as cityId FROM police_stations WHERE id = ?')
        .get(nextStationId) as { id: string; districtId: string; cityId?: string | null } | undefined;
      if (!st || st.districtId !== scope.districtId || st.cityId !== scope.cityId) {
        return res.status(403).json({ error: 'Forbidden: Target station belongs to another jurisdiction.' });
      }
    }

    const nextTeamId: string | null =
      body.teamId !== undefined ? (body.teamId ? String(body.teamId).trim() : null) : target.teamId;
    if (nextTeamId) {
      const tm = db
        .prepare('SELECT id, district_id as districtId, city_id as cityId FROM teams WHERE id = ?')
        .get(nextTeamId) as { id: string; districtId: string; cityId?: string | null } | undefined;
      if (!tm || tm.districtId !== scope.districtId || (tm.cityId && tm.cityId !== scope.cityId)) {
        return res.status(403).json({ error: 'Forbidden: Target team belongs to another jurisdiction.' });
      }
    }

    const nextName =
      typeof body.name === 'string' && body.name.trim() ? body.name.trim() : target.name;
    const nextActive =
      body.accountActive !== undefined ? (body.accountActive ? 1 : 0) : target.accountActive;

    db.prepare(`
      UPDATE users
      SET name = ?, role = ?, police_station_id = ?, team_id = ?, account_active = ?
      WHERE id = ?
    `).run(nextName, nextRole, nextStationId, nextTeamId, nextActive, target.id);

    AuditService.log(
      req.user.id,
      `Updated user ${nextName} (${target.badgeNumber}): role=${target.role}->${nextRole}, active=${Boolean(nextActive)}`,
      req.ip || null,
      scope.districtId,
      { cityId: scope.cityId, category: 'user_admin', targetId: target.id }
    );

    const updatedUser = db
      .prepare(`
        SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.status,
               COALESCE(u.account_active, 1) as accountActive,
               u.team_id as teamId, t.name as teamName,
               u.district_id as districtId, u.city_id as cityId,
               u.police_station_id as policeStationId, ps.name as policeStationName
        FROM users u
        LEFT JOIN teams t ON u.team_id = t.id
        LEFT JOIN police_stations ps ON u.police_station_id = ps.id
        WHERE u.id = ?
      `)
      .get(target.id) as any;

    const socketManager = req.app.get('socketManager');
    emitScopedEvent(
      socketManager,
      'city:users_updated',
      { districtId: scope.districtId, cityId: scope.cityId },
      { userId: target.id }
    );

    res.json({
      success: true,
      user: { ...updatedUser, accountActive: Boolean(updatedUser.accountActive) }
    });
  } catch (error) {
    return handleApiError(res, error, 'Failed to update city user.');
  }
});

// GET /api/city/audit-logs — Immutable city-scoped administrative & operational audit trail
router.get('/city/audit-logs', authenticateJWT, requirePermission('audit:view'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    if (isCityRole(req.user.role) && !scope.cityId) {
      return res.status(403).json({ error: 'Forbidden: Missing operational city assignment.' });
    }
    const logs = AuditService.getCityScopedLogs(
      { districtId: scope.districtId, cityId: scope.cityId },
      {
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        limit: req.query.limit ? Number(req.query.limit) : 100
      }
    );
    res.json({ items: logs, immutable: true });
  } catch (error) {
    return handleApiError(res, error, 'Failed to load city audit logs.');
  }
});

// =========================================================================
// PROMPT 10: STATE PORTAL OVERSIGHT, ESCALATIONS, INTELLIGENCE & GOVERNANCE
// =========================================================================

// GET /api/state/command-summary — Consolidated real statewide situational oversight for State Admin
router.get('/state/command-summary', authenticateJWT, requireRole('state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const districts = db
      .prepare(`
        SELECT id, code, name, state_name as stateName, center_lat as centerLat, center_lng as centerLng,
               status, last_sync_at as lastSyncAt, created_at as createdAt
        FROM districts
        ORDER BY created_at ASC
      `)
      .all() as Array<any>;

    const cities = db
      .prepare(`
        SELECT c.id, c.code, c.name, c.district_id as districtId, d.name as districtName,
               c.jurisdiction_type as jurisdictionType, c.center_lat as centerLat, c.center_lng as centerLng,
               c.status, c.created_at as createdAt, c.updated_at as updatedAt
        FROM cities c
        LEFT JOIN districts d ON c.district_id = d.id
        ORDER BY c.district_id ASC, c.name ASC
      `)
      .all() as Array<any>;

    const stationTotals = db
      .prepare(`
        SELECT COUNT(*) as totalStations,
               SUM(CASE WHEN city_id IS NOT NULL THEN 1 ELSE 0 END) as mappedStations,
               SUM(CASE WHEN city_id IS NULL THEN 1 ELSE 0 END) as unmappedStations
        FROM police_stations
      `)
      .get() as { totalStations: number; mappedStations: number | null; unmappedStations: number | null };

    const terminalStates = "('resolved', 'closed', 'unable_to_verify', 'accidental_cancelled')";

    const activeAssignmentsByOfficer = new Set<string>(
      (
        db
          .prepare(`
            SELECT DISTINCT assignee_id as id FROM dispatch_assignments
            WHERE assignee_type = 'officer'
              AND status IN ('pending', 'assigned', 'acknowledged', 'en_route', 'on_scene', 'assistance_provided')
          `)
          .all() as Array<{ id: string }>
      ).map(r => r.id)
    );

    const districtSummaries = districts.map(d => {
      const incCounts = db
        .prepare(`
          SELECT
            SUM(CASE WHEN merged_into_incident_id IS NULL AND COALESCE(lifecycle_state, 'received') NOT IN ${terminalStates} AND status != 'Closed' THEN 1 ELSE 0 END) as activeIncidents,
            SUM(CASE WHEN merged_into_incident_id IS NULL AND COALESCE(lifecycle_state, 'received') NOT IN ${terminalStates} AND status != 'Closed' AND (urgency = 'critical' OR priority = 'P1') THEN 1 ELSE 0 END) as criticalIncidents,
            SUM(CASE WHEN merged_into_incident_id IS NULL AND COALESCE(lifecycle_state, 'received') NOT IN ${terminalStates} AND status != 'Closed' AND COALESCE(confidence, 'unknown') != 'verified' AND COALESCE(lifecycle_state, 'received') != 'confirmed' THEN 1 ELSE 0 END) as awaitingVerification,
            SUM(CASE WHEN merged_into_incident_id IS NULL AND COALESCE(lifecycle_state, 'received') NOT IN ${terminalStates} AND status != 'Closed' AND NOT EXISTS (SELECT 1 FROM dispatch_assignments da WHERE da.incident_id = incidents.id AND da.status NOT IN ('completed', 'cancelled', 'unavailable')) THEN 1 ELSE 0 END) as awaitingResponse,
            SUM(CASE WHEN merged_into_incident_id IS NULL AND (COALESCE(lifecycle_state, 'received') IN ('resolved', 'closed') OR status IN ('Resolved', 'Closed')) THEN 1 ELSE 0 END) as resolvedOrClosed,
            SUM(CASE WHEN merged_into_incident_id IS NOT NULL THEN 1 ELSE 0 END) as mergedOut
          FROM incidents
          WHERE district_id = ?
        `)
        .get(d.id) as any;

      const escCounts = db
        .prepare(`
          SELECT
            SUM(CASE WHEN authority_level = 'state' AND status NOT IN ('resolved', 'closed', 'dismissed') THEN 1 ELSE 0 END) as activeStateEscalations,
            SUM(CASE WHEN authority_level = 'state' AND status IN ('submitted', 'received') THEN 1 ELSE 0 END) as unacknowledgedStateEscalations,
            SUM(CASE WHEN authority_level = 'district' AND status NOT IN ('resolved', 'closed', 'dismissed') THEN 1 ELSE 0 END) as activeCityEscalations
          FROM incident_escalations
          WHERE district_id = ?
        `)
        .get(d.id) as any;

      const stCounts = db
        .prepare(`
          SELECT COUNT(*) as totalStations,
                 SUM(CASE WHEN city_id IS NOT NULL THEN 1 ELSE 0 END) as mappedStations,
                 SUM(CASE WHEN city_id IS NULL THEN 1 ELSE 0 END) as unmappedStations
          FROM police_stations
          WHERE district_id = ?
        `)
        .get(d.id) as any;

      const distOfficers = db
        .prepare(`
          SELECT id, status, last_heartbeat as lastHeartbeat
          FROM users
          WHERE district_id = ? AND role = 'officer' AND COALESCE(account_active, 1) = 1
        `)
        .all(d.id) as Array<{ id: string; status: string; lastHeartbeat: number | null }>;

      let available = 0;
      let busy = 0;
      let unavailable = 0;
      let unknown = 0;
      for (const off of distOfficers) {
        if (['Offline', 'Lost Connection', 'Emergency'].includes(off.status)) {
          if (off.lastHeartbeat) unavailable += 1;
          else unknown += 1;
        } else if (activeAssignmentsByOfficer.has(off.id) || ['Busy', 'Assigned'].includes(off.status)) {
          busy += 1;
        } else if (['Available', 'Patrolling'].includes(off.status)) {
          available += 1;
        } else {
          unknown += 1;
        }
      }

      const activeIncidents = incCounts?.activeIncidents || 0;
      const criticalIncidents = incCounts?.criticalIncidents || 0;
      const awaitingResponse = incCounts?.awaitingResponse || 0;
      const unackStateEsc = escCounts?.unacknowledgedStateEscalations || 0;

      const pressureLevel: 'high' | 'elevated' | 'normal' =
        criticalIncidents > 0 || unackStateEsc > 0 || awaitingResponse >= 3
          ? 'high'
          : activeIncidents > 0 || awaitingResponse > 0 || (escCounts?.activeCityEscalations || 0) > 0
            ? 'elevated'
            : 'normal';

      return {
        districtId: d.id,
        districtCode: d.code,
        districtName: d.name,
        status: d.status,
        lastSyncAt: d.lastSyncAt,
        cityCount: cities.filter(c => c.districtId === d.id).length,
        totalStations: stCounts?.totalStations || 0,
        mappedStations: stCounts?.mappedStations || 0,
        unmappedStations: stCounts?.unmappedStations || 0,
        activeIncidents,
        criticalIncidents,
        awaitingVerification: incCounts?.awaitingVerification || 0,
        awaitingResponse,
        resolvedOrClosed: incCounts?.resolvedOrClosed || 0,
        mergedOut: incCounts?.mergedOut || 0,
        activeStateEscalations: escCounts?.activeStateEscalations || 0,
        unacknowledgedStateEscalations: unackStateEsc,
        activeCityEscalations: escCounts?.activeCityEscalations || 0,
        officerCounts: {
          total: distOfficers.length,
          available,
          busy,
          unavailable,
          unknown
        },
        pressureLevel
      };
    });

    const majorIncidents = db
      .prepare(`
        SELECT i.id,
               COALESCE(i.reference_number, 'INC-' || UPPER(SUBSTR(REPLACE(i.id, '-', ''), 1, 10))) as referenceNumber,
               i.title, i.description, i.category, i.priority, i.status,
               COALESCE(i.lifecycle_state, 'received') as lifecycleState,
               COALESCE(i.urgency, CASE i.priority WHEN 'P1' THEN 'critical' WHEN 'P2' THEN 'high' WHEN 'P3' THEN 'medium' ELSE 'low' END) as urgency,
               COALESCE(i.confidence, 'unknown') as confidence,
               i.location_lat as locationLat, i.location_lng as locationLng,
               i.district_id as districtId, d.name as districtName,
               i.city_id as cityId, i.city_name as cityName,
               i.police_station_id as policeStationId, i.police_station_name as policeStationName,
               i.operator_acknowledged_at as operatorAcknowledgedAt,
               i.escalated_at as escalatedAt,
               i.timestamp, COALESCE(i.updated_at, i.timestamp) as updatedAt,
               (SELECT COUNT(*) FROM dispatch_assignments da WHERE da.incident_id = i.id AND da.status NOT IN ('completed', 'cancelled', 'unavailable')) as activeAssignmentCount,
               (SELECT ie.id FROM incident_escalations ie WHERE ie.incident_id = i.id AND ie.status NOT IN ('resolved', 'closed', 'dismissed') ORDER BY ie.submitted_at DESC LIMIT 1) as openEscalationId,
               (SELECT ie.authority_level FROM incident_escalations ie WHERE ie.incident_id = i.id AND ie.status NOT IN ('resolved', 'closed', 'dismissed') ORDER BY ie.submitted_at DESC LIMIT 1) as openEscalationAuthority,
               (SELECT ie.status FROM incident_escalations ie WHERE ie.incident_id = i.id AND ie.status NOT IN ('resolved', 'closed', 'dismissed') ORDER BY ie.submitted_at DESC LIMIT 1) as openEscalationStatus
        FROM incidents i
        LEFT JOIN districts d ON i.district_id = d.id
        WHERE i.merged_into_incident_id IS NULL
          AND COALESCE(i.lifecycle_state, 'received') NOT IN ${terminalStates}
          AND i.status != 'Closed'
          AND (
            i.urgency IN ('critical', 'high')
            OR i.priority = 'P1'
            OR i.escalated_at IS NOT NULL
            OR i.category LIKE '%disaster%'
            OR EXISTS (SELECT 1 FROM incident_escalations ie WHERE ie.incident_id = i.id AND ie.status NOT IN ('resolved', 'closed', 'dismissed'))
          )
        ORDER BY
          CASE WHEN openEscalationId IS NOT NULL THEN 0 ELSE 1 END ASC,
          CASE COALESCE(i.urgency, 'medium') WHEN 'critical' THEN 0 WHEN 'high' THEN 1 ELSE 2 END ASC,
          i.timestamp DESC
        LIMIT 60
      `)
      .all() as Array<any>;

    const recentEscalations = EscalationService.listStateEscalations({ authorityLevel: 'all', limit: 25 }) as Array<any>;
    const recentAudits = db
      .prepare(`
        SELECT a.id, a.user_id as userId, u.name as actorName, u.role as actorRole,
               a.district_id as districtId, a.city_id as cityId, a.category, a.action, a.timestamp
        FROM audit_logs a
        LEFT JOIN users u ON a.user_id = u.id
        ORDER BY a.timestamp DESC
        LIMIT 25
      `)
      .all() as Array<any>;

    const overviewCounts = {
      totalDistricts: districts.length,
      totalCities: cities.length,
      cityJurisdictions: cities.filter(c => c.jurisdictionType === 'city').length,
      campusJurisdictions: cities.filter(c => c.jurisdictionType === 'campus').length,
      totalStations: stationTotals?.totalStations || 0,
      mappedStations: stationTotals?.mappedStations || 0,
      unmappedStations: stationTotals?.unmappedStations || 0,
      activeIncidents: districtSummaries.reduce((acc, d) => acc + d.activeIncidents, 0),
      criticalIncidents: districtSummaries.reduce((acc, d) => acc + d.criticalIncidents, 0),
      awaitingVerification: districtSummaries.reduce((acc, d) => acc + d.awaitingVerification, 0),
      awaitingResponse: districtSummaries.reduce((acc, d) => acc + d.awaitingResponse, 0),
      resolvedIncidents: districtSummaries.reduce((acc, d) => acc + d.resolvedOrClosed, 0),
      mergedOutIncidents: districtSummaries.reduce((acc, d) => acc + d.mergedOut, 0),
      activeStateEscalations: districtSummaries.reduce((acc, d) => acc + d.activeStateEscalations, 0),
      unacknowledgedStateEscalations: districtSummaries.reduce((acc, d) => acc + d.unacknowledgedStateEscalations, 0),
      activeCityEscalations: districtSummaries.reduce((acc, d) => acc + d.activeCityEscalations, 0)
    };

    res.json({
      overview: overviewCounts,
      districtSummaries,
      cities,
      majorIncidents,
      recentEscalations,
      recentAudits,
      generatedAt: Date.now()
    });
  } catch (error) {
    return handleApiError(res, error, 'Failed to build statewide command summary.');
  }
});

// GET /api/state/districts/:id — Read-only District Oversight Detail View for State Admin
router.get('/state/districts/:id', authenticateJWT, requireRole('state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const districtId = req.params.id;
    const district = db
      .prepare(`
        SELECT id, code, name, state_name as stateName, center_lat as centerLat, center_lng as centerLng,
               status, last_sync_at as lastSyncAt, created_at as createdAt
        FROM districts WHERE id = ?
      `)
      .get(districtId) as any;

    if (!district) return res.status(404).json({ error: 'District not found.' });

    const cities = db
      .prepare(`
        SELECT id, code, name, district_id as districtId, jurisdiction_type as jurisdictionType,
               center_lat as centerLat, center_lng as centerLng, status
        FROM cities WHERE district_id = ? ORDER BY name ASC
      `)
      .all(districtId);

    const stations = db
      .prepare(`
        SELECT ps.id, ps.code, ps.name, ps.city_id as cityId, c.name as cityName,
               ps.source, ps.status, ps.lat, ps.lng
        FROM police_stations ps
        LEFT JOIN cities c ON ps.city_id = c.id
        WHERE ps.district_id = ?
        ORDER BY CASE WHEN ps.city_id IS NOT NULL THEN 0 ELSE 1 END ASC, ps.name ASC
        LIMIT 200
      `)
      .all(districtId) as Array<any>;

    const stationCounts = db
      .prepare(`
        SELECT COUNT(*) as total,
               SUM(CASE WHEN city_id IS NOT NULL THEN 1 ELSE 0 END) as mapped,
               SUM(CASE WHEN city_id IS NULL THEN 1 ELSE 0 END) as unmapped
        FROM police_stations WHERE district_id = ?
      `)
      .get(districtId) as any;

    const incidents = IncidentService.queryIncidents({
      districtId,
      view: 'all',
      sort: 'urgency',
      page: 1,
      pageSize: 50
    });

    const escalations = EscalationService.listStateEscalations({
      authorityLevel: 'all',
      districtId,
      limit: 100
    });

    const analytics = AnalyticsService.getStateAnalytics({ districtId });

    const officers = db
      .prepare(`
        SELECT u.id, u.badge_number as badgeNumber, u.name, u.status, u.last_heartbeat as lastHeartbeat,
               u.city_id as cityId, u.police_station_id as policeStationId, ps.name as policeStationName
        FROM users u
        LEFT JOIN police_stations ps ON u.police_station_id = ps.id
        WHERE u.district_id = ? AND u.role = 'officer' AND COALESCE(u.account_active, 1) = 1
        ORDER BY u.name ASC
      `)
      .all(districtId);

    const facilities = db
      .prepare(`
        SELECT id, category, sub_type as subType, name, status, total_capacity as totalCapacity,
               available_count as availableCount, personnel_count as personnelCount, updated_at as updatedAt
        FROM facilities WHERE district_id = ? ORDER BY category ASC, name ASC
      `)
      .all(districtId);

    res.json({
      readOnlyOversight: true,
      district,
      cities,
      stationSummary: {
        total: stationCounts?.total || 0,
        mapped: stationCounts?.mapped || 0,
        unmapped: stationCounts?.unmapped || 0
      },
      stations,
      incidents: incidents.items,
      incidentViewCounts: incidents.viewCounts,
      escalations,
      analytics,
      officers,
      facilities
    });
  } catch (error) {
    return handleApiError(res, error, 'Failed to load district oversight detail.');
  }
});

// POST /api/district/escalations — Submit District-to-State escalation (preserves incident ownership & assignments)
router.post('/district/escalations', authenticateJWT, requireRole('dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { incidentId, category, reason, supportingNotes, relatedIncidentIds } = req.body || {};
  if (!incidentId || typeof incidentId !== 'string') {
    return res.status(400).json({ error: 'Valid incidentId is required.' });
  }

  try {
    const scope = resolveRequestScope(req);
    const escalation = EscalationService.submitDistrictToStateEscalation({
      incidentId: incidentId.trim(),
      actorId: req.user.id,
      actorName: req.user.name,
      actorRole: req.user.role,
      authoritativeDistrictId: scope.districtId,
      category: category as EscalationCategory,
      reason: typeof reason === 'string' ? reason : '',
      supportingNotes: typeof supportingNotes === 'string' ? supportingNotes : undefined,
      relatedIncidentIds: Array.isArray(relatedIncidentIds) ? relatedIncidentIds : undefined,
      ipAddress: req.ip || null
    });

    const refreshedIncident = IncidentService.getIncidentById(escalation.incidentId);
    const socketManager = req.app.get('socketManager');
    emitScopedEvent(
      socketManager,
      'escalation:created',
      {
        districtId: escalation.districtId,
        cityId: escalation.cityId,
        policeStationId: escalation.policeStationId
      },
      { escalation, incident: refreshedIncident }
    );
    emitScopedEvent(
      socketManager,
      'timeline:updated',
      {
        districtId: escalation.districtId,
        cityId: escalation.cityId,
        policeStationId: escalation.policeStationId
      },
      { incidentId: escalation.incidentId }
    );
    if (refreshedIncident) {
      broadcastIncidentToHierarchy(socketManager, refreshedIncident, { emitEscalated: true });
    }
    res.status(201).json({ success: true, escalation, incident: refreshedIncident });
  } catch (error) {
    return handleApiError(res, error, 'Failed to submit District-to-State escalation.');
  }
});

// GET /api/state/escalations — Statewide escalation oversight for state_admin, or district-scoped for dispatcher
router.get('/state/escalations', authenticateJWT, requireRole('state_admin', 'dispatcher'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const isState = req.user.role === 'state_admin';
    const districtId = isState
      ? typeof req.query.districtId === 'string'
        ? req.query.districtId
        : undefined
      : req.user.districtId;
    const authorityLevel =
      req.query.authorityLevel === 'state' || req.query.authorityLevel === 'district'
        ? req.query.authorityLevel
        : 'all';

    const items = EscalationService.listStateEscalations({
      authorityLevel,
      districtId,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      incidentId: typeof req.query.incidentId === 'string' ? req.query.incidentId : undefined,
      limit: req.query.limit ? Number(req.query.limit) : 200
    });

    res.json({ items });
  } catch (error) {
    return handleApiError(res, error, 'Failed to load state escalations.');
  }
});

// GET /api/escalations/:id — Scoped detailed escalation record & complete audit timeline
router.get('/escalations/:id', authenticateJWT, requirePermission('incidents:view'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const details = EscalationService.getEscalationWithHistory(req.params.id);
    if (!details) return res.status(404).json({ error: 'Escalation not found.' });
    if (details.incident && !canAccessIncident(req.user, details.incident)) {
      return res.status(403).json({ error: 'Forbidden: Escalation is outside your organisational scope.' });
    }
    res.json(details);
  } catch (error) {
    return handleApiError(res, error, 'Failed to load escalation details.');
  }
});

// GET /api/state/analytics — Statewide & District-filtered Intelligence reusing AnalyticsService
router.get('/state/analytics', authenticateJWT, requireRole('state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const analytics = AnalyticsService.getStateAnalytics({
      districtId: typeof req.query.districtId === 'string' ? req.query.districtId : undefined,
      fromTs: req.query.fromTs ? Number(req.query.fromTs) : undefined,
      toTs: req.query.toTs ? Number(req.query.toTs) : undefined,
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      urgency: typeof req.query.urgency === 'string' ? req.query.urgency : undefined
    });
    res.json(analytics);
  } catch (error) {
    return handleApiError(res, error, 'Failed to compute statewide analytics.');
  }
});

// GET /api/state/resources — Statewide read-only operational resources overview (honest availability)
router.get('/state/resources', authenticateJWT, requireRole('state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const districts = db
      .prepare('SELECT id, code, name, status FROM districts ORDER BY created_at ASC')
      .all() as Array<{ id: string; code: string; name: string; status: string }>;

    const activeOfficerAssignments = new Set<string>(
      (
        db
          .prepare(`
            SELECT DISTINCT assignee_id as id FROM dispatch_assignments
            WHERE assignee_type = 'officer'
              AND status IN ('pending', 'assigned', 'acknowledged', 'en_route', 'on_scene', 'assistance_provided')
          `)
          .all() as Array<{ id: string }>
      ).map(r => r.id)
    );

    const districtRows = districts.map(d => {
      const officers = db
        .prepare(`
          SELECT id, status, last_heartbeat as lastHeartbeat
          FROM users WHERE district_id = ? AND role = 'officer' AND COALESCE(account_active, 1) = 1
        `)
        .all(d.id) as Array<{ id: string; status: string; lastHeartbeat: number | null }>;

      let available = 0;
      let busy = 0;
      let unavailable = 0;
      let unknown = 0;
      for (const off of officers) {
        if (['Offline', 'Lost Connection', 'Emergency'].includes(off.status)) {
          if (off.lastHeartbeat) unavailable += 1;
          else unknown += 1;
        } else if (activeOfficerAssignments.has(off.id) || ['Busy', 'Assigned'].includes(off.status)) {
          busy += 1;
        } else if (['Available', 'Patrolling'].includes(off.status)) {
          available += 1;
        } else {
          unknown += 1;
        }
      }

      const teamCountRow = db
        .prepare('SELECT COUNT(*) as c FROM teams WHERE district_id = ?')
        .get(d.id) as { c: number };
      const stRow = db
        .prepare(`
          SELECT COUNT(*) as total,
                 SUM(CASE WHEN city_id IS NOT NULL THEN 1 ELSE 0 END) as mapped,
                 SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) as active
          FROM police_stations WHERE district_id = ?
        `)
        .get(d.id) as any;
      const facRows = db
        .prepare(`
          SELECT category, COUNT(*) as count, SUM(available_count) as availableCount, SUM(total_capacity) as totalCapacity
          FROM facilities WHERE district_id = ? GROUP BY category
        `)
        .all(d.id) as Array<any>;

      const facByCat: Record<string, { count: number; availableCount: number; totalCapacity: number }> = {};
      for (const f of facRows) {
        facByCat[f.category] = {
          count: f.count || 0,
          availableCount: f.availableCount || 0,
          totalCapacity: f.totalCapacity || 0
        };
      }

      return {
        districtId: d.id,
        districtCode: d.code,
        districtName: d.name,
        districtStatus: d.status,
        teamsCount: teamCountRow?.c || 0,
        stations: {
          total: stRow?.total || 0,
          mappedToCities: stRow?.mapped || 0,
          active: stRow?.active || 0
        },
        officers: {
          total: officers.length,
          available,
          busy,
          unavailable,
          unknown
        },
        facilitiesByCategory: facByCat
      };
    });

    const totals = districtRows.reduce(
      (acc, r) => {
        acc.officersTotal += r.officers.total;
        acc.officersAvailable += r.officers.available;
        acc.officersBusy += r.officers.busy;
        acc.officersUnavailable += r.officers.unavailable;
        acc.officersUnknown += r.officers.unknown;
        acc.teamsTotal += r.teamsCount;
        acc.stationsTotal += r.stations.total;
        acc.stationsMapped += r.stations.mappedToCities;
        acc.stationsActive += r.stations.active;
        return acc;
      },
      {
        officersTotal: 0,
        officersAvailable: 0,
        officersBusy: 0,
        officersUnavailable: 0,
        officersUnknown: 0,
        teamsTotal: 0,
        stationsTotal: 0,
        stationsMapped: 0,
        stationsActive: 0
      }
    );

    res.json({ totals, districts: districtRows, generatedAt: Date.now() });
  } catch (error) {
    return handleApiError(res, error, 'Failed to compile statewide resource overview.');
  }
});

// GET /api/state/users — Statewide read directory (omits pin_hash cleanly)
router.get('/state/users', authenticateJWT, requireRole('state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const conds: string[] = ['1=1'];
    const params: any[] = [];
    if (typeof req.query.districtId === 'string' && req.query.districtId !== 'all') {
      conds.push('u.district_id = ?');
      params.push(req.query.districtId);
    }
    if (typeof req.query.role === 'string' && req.query.role !== 'all') {
      conds.push('u.role = ?');
      params.push(req.query.role);
    }
    const users = db
      .prepare(`
        SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.status,
               COALESCE(u.account_active, 1) as accountActive,
               u.team_id as teamId, t.name as teamName,
               u.district_id as districtId, d.name as districtName,
               COALESCE(u.city_id, ps.city_id) as cityId, c.name as cityName,
               u.police_station_id as policeStationId, ps.name as policeStationName,
               u.last_heartbeat as lastHeartbeat
        FROM users u
        LEFT JOIN districts d ON u.district_id = d.id
        LEFT JOIN police_stations ps ON u.police_station_id = ps.id
        LEFT JOIN cities c ON COALESCE(u.city_id, ps.city_id) = c.id
        LEFT JOIN teams t ON u.team_id = t.id
        WHERE ${conds.join(' AND ')}
        ORDER BY CASE u.role
          WHEN 'state_admin' THEN 1
          WHEN 'dispatcher' THEN 2
          WHEN 'city_commander' THEN 3
          WHEN 'city_dispatcher' THEN 4
          WHEN 'station_commander' THEN 5
          ELSE 6
        END ASC, u.name ASC
      `)
      .all(...params) as Array<any>;

    res.json({
      users: users.map(u => ({ ...u, accountActive: Boolean(u.accountActive) })),
      manageableRoles: (['dispatcher', 'city_commander', 'city_dispatcher', 'station_commander', 'officer'] as UserRole[])
    });
  } catch (error) {
    return handleApiError(res, error, 'Failed to list statewide user directory.');
  }
});

// PATCH /api/state/users/:id — Role-bounded governance update by State Admin (blocks self-edit & state_admin promotion)
router.patch('/state/users/:id', authenticateJWT, requireRole('state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const body = req.body || {};

  try {
    const target = db
      .prepare(`
        SELECT id, badge_number as badgeNumber, name, role, district_id as districtId,
               city_id as cityId, police_station_id as policeStationId, COALESCE(account_active, 1) as accountActive
        FROM users WHERE id = ?
      `)
      .get(req.params.id) as any;

    if (!target) return res.status(404).json({ error: 'Target user not found.' });
    if (target.id === req.user.id) {
      return res.status(403).json({ error: 'Forbidden: State Admin cannot alter or deactivate their own active account.' });
    }
    if (!canManageTargetRole('state_admin', target.role)) {
      return res.status(403).json({ error: `Forbidden: Cannot modify account with protected role '${target.role}'.` });
    }

    let nextRole: UserRole = target.role;
    if (typeof body.role === 'string' && body.role !== target.role) {
      if (!ALL_USER_ROLES.includes(body.role as UserRole) || !canManageTargetRole('state_admin', body.role as UserRole)) {
        return res.status(403).json({
          error: `Forbidden: Cannot promote or assign protected role '${body.role}'.`
        });
      }
      nextRole = body.role as UserRole;
    }

    const nextName = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : target.name;
    const nextActive = body.accountActive !== undefined ? (body.accountActive ? 1 : 0) : target.accountActive;

    db.prepare(`UPDATE users SET name = ?, role = ?, account_active = ? WHERE id = ?`).run(
      nextName,
      nextRole,
      nextActive,
      target.id
    );

    AuditService.log(
      req.user.id,
      `State Admin updated user ${nextName} (${target.badgeNumber}): role=${target.role}->${nextRole}, active=${Boolean(nextActive)}`,
      req.ip || null,
      target.districtId,
      { cityId: target.cityId || null, category: 'user_admin', targetId: target.id }
    );

    const updated = db
      .prepare(`
        SELECT id, badge_number as badgeNumber, name, role, status,
               COALESCE(account_active, 1) as accountActive,
               district_id as districtId, city_id as cityId, police_station_id as policeStationId
        FROM users WHERE id = ?
      `)
      .get(target.id) as any;

    const socketManager = req.app.get('socketManager');
    if (updated.cityId) {
      emitScopedEvent(
        socketManager,
        'city:users_updated',
        { districtId: updated.districtId, cityId: updated.cityId },
        { userId: updated.id }
      );
    }

    res.json({ success: true, user: { ...updated, accountActive: Boolean(updated.accountActive) } });
  } catch (error) {
    return handleApiError(res, error, 'Failed to update state-managed user.');
  }
});

// GET /api/state/audit-logs — Immutable statewide administrative & operational audit log
router.get('/state/audit-logs', authenticateJWT, requireRole('state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const conds: string[] = ['1=1'];
    const params: any[] = [];
    if (typeof req.query.districtId === 'string' && req.query.districtId !== 'all') {
      conds.push('a.district_id = ?');
      params.push(req.query.districtId);
    }
    if (typeof req.query.category === 'string' && req.query.category !== 'all') {
      conds.push('a.category = ?');
      params.push(req.query.category);
    }
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const q = `%${req.query.search.trim().toLowerCase()}%`;
      conds.push("(LOWER(a.action) LIKE ? OR LOWER(COALESCE(u.name, '')) LIKE ? OR LOWER(COALESCE(a.target_id, '')) LIKE ?)");
      params.push(q, q, q);
    }
    const limit = Math.min(Math.max(req.query.limit ? Number(req.query.limit) : 120, 1), 300);

    const items = db
      .prepare(`
        SELECT a.id, a.user_id as userId, u.name as actorName, u.role as actorRole,
               a.district_id as districtId, d.name as districtName,
               a.city_id as cityId, a.category, a.target_id as targetId,
               a.action, a.ip_address as ipAddress, a.timestamp
        FROM audit_logs a
        LEFT JOIN users u ON a.user_id = u.id
        LEFT JOIN districts d ON a.district_id = d.id
        WHERE ${conds.join(' AND ')}
        ORDER BY a.timestamp DESC
        LIMIT ?
      `)
      .all(...params, limit);

    res.json({ items, immutable: true });
  } catch (error) {
    return handleApiError(res, error, 'Failed to load statewide audit logs.');
  }
});

// =========================================================================
// PROMPT 11: DISTRICT PORTAL COMMAND, COORDINATION, ANALYTICS & ADMIN
// =========================================================================

// GET /api/district/overview — Consolidated operational overview for the authenticated District
router.get('/district/overview', authenticateJWT, requireRole('dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    const data = DistrictPortalService.getDistrictOverview(scope.districtId);
    res.json(data);
  } catch (error) {
    return handleApiError(res, error, 'Failed to load district operational overview.');
  }
});

// GET /api/district/cities/:id — Read-only City / Campus jurisdiction detail view within authenticated District
router.get('/district/cities/:id', authenticateJWT, requireRole('dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    const detail = DistrictPortalService.getJurisdictionDetail(scope.districtId, String(req.params.id || '').trim());
    res.json(detail);
  } catch (error) {
    return handleApiError(res, error, 'Failed to load jurisdiction detail.');
  }
});

// GET /api/district/resources — District-wide resource directory & honest availability across stations, officers, teams & facilities
router.get('/district/resources', authenticateJWT, requireRole('dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    const cityFilter =
      req.query.cityFilterId === 'unmapped'
        ? 'unmapped'
        : scope.cityId
          ? scope.cityId
          : typeof req.query.cityId === 'string' && req.query.cityId.trim() && req.query.cityId !== 'all'
            ? req.query.cityId.trim()
            : undefined;
    const resources = DistrictPortalService.getDistrictResourceDirectory(scope.districtId, { cityId: cityFilter });
    res.json(resources);
  } catch (error) {
    return handleApiError(res, error, 'Failed to load district resource directory.');
  }
});

// GET /api/district/coordination — Cross-jurisdiction incident & escalation coordination workspace feed
router.get('/district/coordination', authenticateJWT, requireRole('dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    const coordination = DistrictPortalService.getCoordinationOverview(scope.districtId);
    res.json(coordination);
  } catch (error) {
    return handleApiError(res, error, 'Failed to load district coordination feed.');
  }
});

// POST /api/district/incidents/:id/coordinate — Explicit audited District coordination note / decision / mutual-aid request
router.post('/district/incidents/:id/coordinate', authenticateJWT, requireRole('dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { action, note, supportingCityId } = req.body || {};
  const allowedActions = ['coordination_note', 'request_cross_city_support', 'coordination_decision'];
  if (!action || !allowedActions.includes(action)) {
    return res.status(400).json({ error: 'Valid District coordination action is required.' });
  }
  try {
    const scope = resolveRequestScope(req);
    const result = DistrictPortalService.recordCoordinationAction({
      incidentId: String(req.params.id || '').trim(),
      authoritativeDistrictId: scope.districtId,
      actorId: req.user.id,
      actorName: req.user.name,
      actorRole: req.user.role,
      action,
      note: typeof note === 'string' ? note : '',
      supportingCityId: typeof supportingCityId === 'string' && supportingCityId.trim() ? supportingCityId.trim() : null,
      ipAddress: req.ip || null
    });

    const socketManager = req.app.get('socketManager');
    emitScopedEvent(
      socketManager,
      'timeline:updated',
      {
        districtId: result.incident.districtId,
        cityId: result.supportingCityId || result.incident.cityId,
        policeStationId: result.incident.policeStationId
      },
      { incidentId: result.incident.id }
    );
    if (result.incident.cityId && result.supportingCityId && result.supportingCityId !== result.incident.cityId) {
      emitScopedEvent(
        socketManager,
        'timeline:updated',
        {
          districtId: result.incident.districtId,
          cityId: result.incident.cityId,
          policeStationId: result.incident.policeStationId
        },
        { incidentId: result.incident.id }
      );
    }
    broadcastIncidentToHierarchy(socketManager, result.incident);
    res.status(201).json({ success: true, ...result });
  } catch (error) {
    return handleApiError(res, error, 'Failed to record coordination action.');
  }
});

// GET /api/district/analytics — District-scoped historical & analytical metrics reusing AnalyticsService
router.get('/district/analytics', authenticateJWT, requireRole('dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    const cityFilter =
      req.query.cityFilterId === 'unmapped'
        ? 'unmapped'
        : scope.cityId
          ? scope.cityId
          : undefined;
    const analytics = AnalyticsService.getDistrictAnalytics(scope.districtId, {
      cityId: cityFilter,
      fromTs: req.query.fromTs ? Number(req.query.fromTs) : undefined,
      toTs: req.query.toTs ? Number(req.query.toTs) : undefined,
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      urgency: typeof req.query.urgency === 'string' ? req.query.urgency : undefined
    });
    res.json(analytics);
  } catch (error) {
    return handleApiError(res, error, 'Failed to compute district analytics.');
  }
});

// GET /api/district/history/export — Strictly district-scoped incident history export (CSV / JSON)
router.get('/district/history/export', authenticateJWT, requireRole('dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    const format = req.query.format === 'csv' ? 'csv' : 'json';
    const unmappedCityOnly = req.query.unmappedOnly === 'true' || req.query.cityFilterId === 'unmapped';
    const stationFilter =
      typeof req.query.policeStationId === 'string' && req.query.policeStationId.trim() && req.query.policeStationId !== 'all'
        ? req.query.policeStationId.trim()
        : undefined;

    const result = IncidentService.queryIncidents({
      districtId: scope.districtId,
      cityId: scope.cityId ?? undefined,
      unmappedCityOnly,
      view: typeof req.query.view === 'string' ? (req.query.view as any) : 'all',
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      urgency: typeof req.query.urgency === 'string' ? req.query.urgency : undefined,
      lifecycleState: typeof req.query.lifecycleState === 'string' ? req.query.lifecycleState : undefined,
      verification: typeof req.query.verification === 'string' ? req.query.verification : undefined,
      stationFilterId: stationFilter,
      assignmentStatus: typeof req.query.assignmentStatus === 'string' ? req.query.assignmentStatus : undefined,
      escalationStatus: typeof req.query.escalationStatus === 'string' ? req.query.escalationStatus : undefined,
      resolutionState: typeof req.query.resolutionState === 'string' ? req.query.resolutionState : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      fromTs: req.query.fromTs ? Number(req.query.fromTs) : undefined,
      toTs: req.query.toTs ? Number(req.query.toTs) : undefined,
      sort: req.query.sort === 'urgency' || req.query.sort === 'updated' ? req.query.sort : 'newest',
      maxExportRows: 1000
    });

    const districtProfile = DistrictPortalService.getDistrictProfile(scope.districtId);
    const generatedAt = Date.now();
    const items = (result.items as any[]).map(item => ({
      referenceNumber: item.referenceNumber,
      incidentId: item.id,
      title: item.title,
      category: item.category || 'uncategorized',
      urgency: item.urgency,
      confidence: item.confidence,
      lifecycleState: item.lifecycleState,
      jurisdictionName: item.cityName || 'Unmapped / Rural District',
      policeStationName: item.policeStationName || 'Unassigned',
      locationLat: item.locationLat ?? null,
      locationLng: item.locationLng ?? null,
      createdAt: item.timestamp,
      acknowledgedAt: item.operatorAcknowledgedAt ?? null,
      resolvedAt: item.resolvedAt ?? null,
      closedAt: item.closedAt ?? null,
      mergedIntoIncidentId: item.mergedIntoIncidentId ?? null,
      assignmentCount: item.assignmentCount ?? 0,
      completedAssignmentCount: item.completedAssignmentCount ?? 0,
      escalationCount: item.escalationCount ?? 0,
      latestEscalationStatus: item.latestEscalationStatus ?? null
    }));

    AuditService.log(
      req.user.id,
      `Exported ${items.length} district incident records (${format.toUpperCase()}) for ${districtProfile?.name || scope.districtId}`,
      req.ip || null,
      scope.districtId,
      { cityId: scope.cityId || null, category: 'export', targetId: scope.districtId }
    );

    if (format === 'csv') {
      const headerMeta = [
        '# HERO District Operational History Export',
        `# District: ${districtProfile?.name || scope.districtId} (${scope.districtId})`,
        `# Exported By: ${req.user.name} (${req.user.role})`,
        `# Generated At: ${new Date(generatedAt).toISOString()}`,
        `# Total Records: ${items.length}`
      ];
      const columns = [
        'Reference Number',
        'Incident ID',
        'Title',
        'Category',
        'Urgency',
        'Verification Confidence',
        'Lifecycle State',
        'Jurisdiction',
        'Police Station',
        'Latitude',
        'Longitude',
        'Created At (ISO)',
        'Operator Acknowledged At (ISO)',
        'Resolved At (ISO)',
        'Closed At (ISO)',
        'Merged Into Incident ID',
        'Total Assignments',
        'Completed Assignments',
        'Escalation Count',
        'Latest Escalation Status'
      ];
      const lines = [
        ...headerMeta,
        columns.map(escapeCsvCell).join(','),
        ...items.map(r =>
          [
            r.referenceNumber,
            r.incidentId,
            r.title,
            r.category,
            r.urgency,
            r.confidence,
            r.lifecycleState,
            r.jurisdictionName,
            r.policeStationName,
            r.locationLat,
            r.locationLng,
            r.createdAt ? new Date(r.createdAt).toISOString() : '',
            r.acknowledgedAt ? new Date(r.acknowledgedAt).toISOString() : '',
            r.resolvedAt ? new Date(r.resolvedAt).toISOString() : '',
            r.closedAt ? new Date(r.closedAt).toISOString() : '',
            r.mergedIntoIncidentId,
            r.assignmentCount,
            r.completedAssignmentCount,
            r.escalationCount,
            r.latestEscalationStatus
          ]
            .map(escapeCsvCell)
            .join(',')
        )
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="hero-district-history-${scope.districtId}-${generatedAt}.csv"`
      );
      return res.send(lines.join('\r\n'));
    }

    res.json({
      generatedAt,
      district: { id: scope.districtId, name: districtProfile?.name || scope.districtId },
      exportedBy: { id: req.user.id, name: req.user.name, role: req.user.role },
      totalMatched: result.total,
      returnedCount: items.length,
      items
    });
  } catch (error) {
    return handleApiError(res, error, 'Failed to export district history.');
  }
});

// GET /api/district/users — District-scoped user & role directory (never exposes credentials/hashes)
router.get('/district/users', authenticateJWT, requireRole('dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    const conds = ['u.district_id = ?'];
    const params: any[] = [scope.districtId];
    if (typeof req.query.role === 'string' && req.query.role !== 'all') {
      conds.push('u.role = ?');
      params.push(req.query.role);
    }
    if (typeof req.query.cityId === 'string' && req.query.cityId !== 'all') {
      if (req.query.cityId === 'unmapped') {
        conds.push('COALESCE(u.city_id, ps.city_id) IS NULL');
      } else {
        conds.push('COALESCE(u.city_id, ps.city_id) = ?');
        params.push(req.query.cityId);
      }
    }

    const users = db
      .prepare(
        `SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.status,
                COALESCE(u.account_active, 1) as accountActive,
                u.team_id as teamId, t.name as teamName,
                u.district_id as districtId, COALESCE(u.city_id, ps.city_id) as cityId,
                c.name as cityName,
                u.police_station_id as policeStationId, ps.name as policeStationName,
                u.last_heartbeat as lastHeartbeat
         FROM users u
         LEFT JOIN teams t ON u.team_id = t.id
         LEFT JOIN police_stations ps ON u.police_station_id = ps.id
         LEFT JOIN cities c ON COALESCE(u.city_id, ps.city_id) = c.id
         WHERE ${conds.join(' AND ')}
         ORDER BY CASE u.role
           WHEN 'state_admin' THEN 1
           WHEN 'dispatcher' THEN 2
           WHEN 'city_commander' THEN 3
           WHEN 'city_dispatcher' THEN 4
           WHEN 'station_commander' THEN 5
           ELSE 6
         END ASC, u.name ASC`
      )
      .all(...params) as Array<any>;

    const manageableRoles = (['city_commander', 'city_dispatcher', 'station_commander', 'officer'] as UserRole[]).filter(
      r => canManageTargetRole(req.user!.role, r)
    );

    res.json({
      users: users.map(u => ({ ...u, accountActive: Boolean(u.accountActive) })),
      manageableRoles
    });
  } catch (error) {
    return handleApiError(res, error, 'Failed to list district user directory.');
  }
});

// POST /api/district/users — Provision role-bounded user strictly inside authenticated District
router.post('/district/users', authenticateJWT, requireRole('dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { badgeNumber, name, pin, role: reqRole, cityId: bodyCityId, policeStationId: bodyStationId, teamId } = req.body || {};
  if (!badgeNumber || !name || typeof badgeNumber !== 'string' || typeof name !== 'string') {
    return res.status(400).json({ error: 'Valid badgeNumber and name are required.' });
  }

  try {
    const scope = resolveRequestScope(req);
    const requestedRole: UserRole =
      typeof reqRole === 'string' && ALL_USER_ROLES.includes(reqRole as UserRole)
        ? (reqRole as UserRole)
        : 'officer';

    if (!canManageTargetRole(req.user.role, requestedRole)) {
      return res.status(403).json({
        error: `Forbidden: Role "${req.user.role}" cannot provision accounts with role "${requestedRole}".`
      });
    }

    let resolvedCityId: string | null =
      typeof bodyCityId === 'string' && bodyCityId.trim() ? bodyCityId.trim() : null;
    if (resolvedCityId) {
      const city = StationDirectoryService.getCityById(resolvedCityId);
      if (!city || city.districtId !== scope.districtId) {
        return res.status(403).json({ error: 'Forbidden: Target city/jurisdiction belongs to another District.' });
      }
    }

    let resolvedStationId: string | null =
      typeof bodyStationId === 'string' && bodyStationId.trim() ? bodyStationId.trim() : null;
    if (resolvedStationId) {
      const st = StationDirectoryService.getStationById(resolvedStationId);
      if (!st || st.districtId !== scope.districtId) {
        return res.status(403).json({ error: 'Forbidden: Target police station belongs to another District.' });
      }
      if (resolvedCityId && st.cityId && st.cityId !== resolvedCityId) {
        return res.status(400).json({ error: 'Police station does not belong to selected city/jurisdiction.' });
      }
      if (!resolvedCityId && st.cityId) {
        resolvedCityId = st.cityId;
      }
    }

    if (isCityRole(requestedRole) && !resolvedCityId) {
      return res.status(400).json({ error: `Valid cityId belonging to your District is required for role "${requestedRole}".` });
    }
    if (requestedRole === 'station_commander' && !resolvedStationId) {
      return res.status(400).json({ error: 'Valid policeStationId belonging to your District is required for station_commander.' });
    }

    const resolvedTeamId: string | null = typeof teamId === 'string' && teamId.trim() ? teamId.trim() : null;
    if (resolvedTeamId) {
      const tm = db
        .prepare('SELECT id, district_id as districtId FROM teams WHERE id = ?')
        .get(resolvedTeamId) as { id: string; districtId: string } | undefined;
      if (!tm || tm.districtId !== scope.districtId) {
        return res.status(403).json({ error: 'Forbidden: Target team belongs to another District.' });
      }
    }

    const cleanBadge = badgeNumber.trim();
    const cleanName = name.trim();
    const effectivePin = typeof pin === 'string' && pin.trim().length >= 4 ? pin.trim() : 'police123';
    const pinHash = bcrypt.hashSync(effectivePin, 10);
    const id = `u_${crypto.randomUUID().slice(0, 8)}`;

    db.prepare(
      `INSERT INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, city_id, police_station_id, last_heartbeat, account_active)
       VALUES (?, ?, ?, ?, ?, 'Offline', 100, ?, ?, ?, ?, ?, 1)`
    ).run(
      id,
      cleanBadge,
      pinHash,
      cleanName,
      requestedRole,
      resolvedTeamId,
      scope.districtId,
      resolvedCityId,
      resolvedStationId,
      Date.now()
    );

    AuditService.log(
      req.user.id,
      `District Admin provisioned ${cleanName} (${cleanBadge}) with role ${requestedRole} in ${scope.districtId}`,
      req.ip || null,
      scope.districtId,
      { cityId: resolvedCityId, category: 'user_admin', targetId: id }
    );

    const createdUser = db
      .prepare(
        `SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.status,
                COALESCE(u.account_active, 1) as accountActive,
                u.team_id as teamId, t.name as teamName,
                u.district_id as districtId, u.city_id as cityId, c.name as cityName,
                u.police_station_id as policeStationId, ps.name as policeStationName
         FROM users u
         LEFT JOIN teams t ON u.team_id = t.id
         LEFT JOIN cities c ON u.city_id = c.id
         LEFT JOIN police_stations ps ON u.police_station_id = ps.id
         WHERE u.id = ?`
      )
      .get(id) as any;

    const socketManager = req.app.get('socketManager');
    emitScopedEvent(
      socketManager,
      'city:users_updated',
      { districtId: scope.districtId, cityId: resolvedCityId },
      { userId: id }
    );

    res.status(201).json({
      success: true,
      user: { ...createdUser, accountActive: Boolean(createdUser.accountActive) }
    });
  } catch (error: any) {
    if (error?.message?.includes('UNIQUE')) {
      return res.status(409).json({ error: 'Badge/login ID already exists.' });
    }
    return handleApiError(res, error, 'Failed to provision district user.');
  }
});

// PATCH /api/district/users/:id — Role-bounded user management inside authenticated District
router.patch('/district/users/:id', authenticateJWT, requireRole('dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const body = req.body || {};

  try {
    const scope = resolveRequestScope(req);
    if ('districtId' in body && body.districtId !== scope.districtId) {
      return res.status(403).json({ error: 'Forbidden: District users cannot move accounts across Districts.' });
    }

    const target = db
      .prepare(
        `SELECT id, badge_number as badgeNumber, name, role, district_id as districtId,
                city_id as cityId, police_station_id as policeStationId, team_id as teamId,
                COALESCE(account_active, 1) as accountActive
         FROM users WHERE id = ?`
      )
      .get(req.params.id) as any;

    if (!target) return res.status(404).json({ error: 'Target user not found.' });
    if (target.districtId !== scope.districtId) {
      return res.status(403).json({ error: 'Forbidden: Target user belongs to another District.' });
    }
    if (target.id === req.user.id) {
      return res.status(403).json({ error: 'Forbidden: Users cannot alter their own role or deactivate their own account.' });
    }
    if (!canManageTargetRole(req.user.role, target.role)) {
      return res.status(403).json({ error: `Forbidden: Role "${req.user.role}" cannot modify accounts with role "${target.role}".` });
    }

    let nextRole: UserRole = target.role;
    if (typeof body.role === 'string' && body.role !== target.role) {
      if (!ALL_USER_ROLES.includes(body.role as UserRole) || !canManageTargetRole(req.user.role, body.role as UserRole)) {
        return res.status(403).json({ error: `Forbidden: Role "${req.user.role}" cannot assign role "${body.role}".` });
      }
      nextRole = body.role as UserRole;
    }

    let nextCityId: string | null =
      body.cityId !== undefined ? (body.cityId ? String(body.cityId).trim() : null) : target.cityId;
    if (nextCityId) {
      const city = StationDirectoryService.getCityById(nextCityId);
      if (!city || city.districtId !== scope.districtId) {
        return res.status(403).json({ error: 'Forbidden: Target city/jurisdiction belongs to another District.' });
      }
    }

    let nextStationId: string | null =
      body.policeStationId !== undefined
        ? body.policeStationId
          ? String(body.policeStationId).trim()
          : null
        : target.policeStationId;
    if (nextStationId) {
      const st = StationDirectoryService.getStationById(nextStationId);
      if (!st || st.districtId !== scope.districtId) {
        return res.status(403).json({ error: 'Forbidden: Target police station belongs to another District.' });
      }
      if (nextCityId && st.cityId && st.cityId !== nextCityId) {
        return res.status(400).json({ error: 'Police station does not belong to target city/jurisdiction.' });
      }
    }

    if (isCityRole(nextRole) && !nextCityId) {
      return res.status(400).json({ error: `Role "${nextRole}" requires a valid cityId within your District.` });
    }
    if (nextRole === 'station_commander' && !nextStationId) {
      return res.status(400).json({ error: 'Role "station_commander" requires a valid policeStationId within your District.' });
    }

    const nextTeamId: string | null =
      body.teamId !== undefined ? (body.teamId ? String(body.teamId).trim() : null) : target.teamId;
    if (nextTeamId) {
      const tm = db.prepare('SELECT id, district_id as districtId FROM teams WHERE id = ?').get(nextTeamId) as
        | { id: string; districtId: string }
        | undefined;
      if (!tm || tm.districtId !== scope.districtId) {
        return res.status(403).json({ error: 'Forbidden: Target team belongs to another District.' });
      }
    }

    const nextName = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : target.name;
    const nextActive = body.accountActive !== undefined ? (body.accountActive ? 1 : 0) : target.accountActive;

    db.prepare(
      `UPDATE users SET name = ?, role = ?, city_id = ?, police_station_id = ?, team_id = ?, account_active = ? WHERE id = ?`
    ).run(nextName, nextRole, nextCityId, nextStationId, nextTeamId, nextActive, target.id);

    AuditService.log(
      req.user.id,
      `District Admin updated user ${nextName} (${target.badgeNumber}): role=${target.role}->${nextRole}, active=${Boolean(nextActive)}`,
      req.ip || null,
      scope.districtId,
      { cityId: nextCityId, category: 'user_admin', targetId: target.id }
    );

    const updatedUser = db
      .prepare(
        `SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.status,
                COALESCE(u.account_active, 1) as accountActive,
                u.team_id as teamId, t.name as teamName,
                u.district_id as districtId, u.city_id as cityId, c.name as cityName,
                u.police_station_id as policeStationId, ps.name as policeStationName
         FROM users u
         LEFT JOIN teams t ON u.team_id = t.id
         LEFT JOIN cities c ON u.city_id = c.id
         LEFT JOIN police_stations ps ON u.police_station_id = ps.id
         WHERE u.id = ?`
      )
      .get(target.id) as any;

    const socketManager = req.app.get('socketManager');
    emitScopedEvent(
      socketManager,
      'city:users_updated',
      { districtId: scope.districtId, cityId: nextCityId },
      { userId: target.id }
    );

    res.json({ success: true, user: { ...updatedUser, accountActive: Boolean(updatedUser.accountActive) } });
  } catch (error) {
    return handleApiError(res, error, 'Failed to update district user.');
  }
});

// GET /api/district/settings — Read District profile & operational configuration
router.get('/district/settings', authenticateJWT, requireRole('dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    const settings = DistrictPortalService.getDistrictSettings(scope.districtId);
    const district = DistrictPortalService.getDistrictProfile(scope.districtId);
    const cities = StationDirectoryService.getCitiesByDistrict(scope.districtId, { includeInactive: true });
    const stationSummary = db
      .prepare(
        `SELECT COUNT(*) as total,
                SUM(CASE WHEN city_id IS NOT NULL THEN 1 ELSE 0 END) as mapped,
                SUM(CASE WHEN city_id IS NULL THEN 1 ELSE 0 END) as unmapped
         FROM police_stations WHERE district_id = ?`
      )
      .get(scope.districtId);
    res.json({ district, cities, stationSummary, settings });
  } catch (error) {
    return handleApiError(res, error, 'Failed to load district operational settings.');
  }
});

// PATCH /api/district/settings — Update authorized District operational configuration
router.patch('/district/settings', authenticateJWT, requireRole('dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    const updated = DistrictPortalService.updateDistrictSettings(
      scope.districtId,
      { id: req.user.id, name: req.user.name, role: req.user.role },
      req.body || {},
      req.ip || null
    );
    res.json({ success: true, settings: updated });
  } catch (error) {
    return handleApiError(res, error, 'Failed to update district operational settings.');
  }
});

// GET /api/district/audit-logs — Immutable District-scoped administrative & operational audit trail
router.get('/district/audit-logs', authenticateJWT, requireRole('dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    const conds = ['a.district_id = ?'];
    const params: any[] = [scope.districtId];
    if (typeof req.query.category === 'string' && req.query.category !== 'all') {
      conds.push('a.category = ?');
      params.push(req.query.category);
    }
    if (typeof req.query.userId === 'string' && req.query.userId !== 'all') {
      conds.push('a.user_id = ?');
      params.push(req.query.userId);
    }
    if (typeof req.query.fromTs === 'string' && req.query.fromTs.trim()) {
      const n = Number(req.query.fromTs);
      if (Number.isFinite(n)) {
        conds.push('a.timestamp >= ?');
        params.push(n);
      }
    }
    if (typeof req.query.toTs === 'string' && req.query.toTs.trim()) {
      const n = Number(req.query.toTs);
      if (Number.isFinite(n)) {
        conds.push('a.timestamp <= ?');
        params.push(n);
      }
    }
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const q = `%${req.query.search.trim().toLowerCase()}%`;
      conds.push("(LOWER(a.action) LIKE ? OR LOWER(COALESCE(u.name, '')) LIKE ? OR LOWER(COALESCE(a.target_id, '')) LIKE ?)");
      params.push(q, q, q);
    }
    const limit = Math.min(Math.max(req.query.limit ? Number(req.query.limit) : 120, 1), 300);

    const items = db
      .prepare(
        `SELECT a.id, a.user_id as userId, u.name as actorName, u.role as actorRole,
                a.district_id as districtId, a.city_id as cityId, c.name as cityName,
                a.category, a.target_id as targetId, a.action, a.ip_address as ipAddress, a.timestamp
         FROM audit_logs a
         LEFT JOIN users u ON a.user_id = u.id
         LEFT JOIN cities c ON a.city_id = c.id
         WHERE ${conds.join(' AND ')}
         ORDER BY a.timestamp DESC
         LIMIT ?`
      )
      .all(...params, limit);

    res.json({ items, immutable: true });
  } catch (error) {
    return handleApiError(res, error, 'Failed to load district audit logs.');
  }
});

// =========================================================================
// PROMPT 12 PART A: POLICE STATION WORKSPACE ROUTES (/api/station/*)
// =========================================================================

function resolveTargetStationId(req: AuthenticatedRequest): string {
  const requestedStation =
    typeof req.query.policeStationId === 'string' && req.query.policeStationId.trim()
      ? req.query.policeStationId.trim()
      : typeof req.query.stationId === 'string' && req.query.stationId.trim()
        ? req.query.stationId.trim()
        : typeof req.body?.policeStationId === 'string' && req.body.policeStationId.trim()
          ? req.body.policeStationId.trim()
          : typeof req.body?.stationId === 'string' && req.body.stationId.trim()
            ? req.body.stationId.trim()
            : undefined;

  const scope = resolveAuthoritativeScope(req.user!, {
    districtId: typeof req.query.districtId === 'string' ? req.query.districtId : req.body?.districtId,
    cityId: typeof req.query.cityId === 'string' ? req.query.cityId : req.body?.cityId,
    policeStationId: requestedStation
  });

  const targetStationId = scope.policeStationId || requestedStation;
  if (!targetStationId) {
    throw new StationPortalError('policeStationId is required for station workspace queries.', 400);
  }
  return targetStationId;
}

// GET /api/station/overview — Station dashboard operational summary & profile
router.get('/station/overview', authenticateJWT, requireRole('station_commander', 'city_commander', 'city_dispatcher', 'dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const stationId = resolveTargetStationId(req);
    res.json(StationPortalService.getStationOverview(stationId));
  } catch (error) {
    return handleApiError(res, error, 'Failed to load station overview.');
  }
});

// GET /api/station/incidents — Incidents assigned to or routed through this police station
router.get('/station/incidents', authenticateJWT, requireRole('station_commander', 'city_commander', 'city_dispatcher', 'dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const stationId = resolveTargetStationId(req);
    const viewParam = typeof req.query.view === 'string' ? req.query.view : 'active';
    const allowedViews = ['active', 'responding', 'on_scene', 'resolved', 'closed', 'merged', 'all'];
    const result = StationPortalService.listStationIncidents(stationId, {
      view: (allowedViews.includes(viewParam) ? viewParam : 'active') as any,
      urgency: typeof req.query.urgency === 'string' ? req.query.urgency : undefined,
      lifecycleState: typeof req.query.lifecycleState === 'string' ? req.query.lifecycleState : undefined,
      assignmentStatus: typeof req.query.assignmentStatus === 'string' ? req.query.assignmentStatus : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      fromTs: req.query.fromTs ? Number(req.query.fromTs) : undefined,
      toTs: req.query.toTs ? Number(req.query.toTs) : undefined,
      page: req.query.page ? Number(req.query.page) : 1,
      pageSize: req.query.pageSize ? Number(req.query.pageSize) : 30
    });
    res.json(result);
  } catch (error) {
    return handleApiError(res, error, 'Failed to load station incidents.');
  }
});

// GET /api/station/assignments — DispatchService assignments strictly for this station & its personnel
router.get('/station/assignments', authenticateJWT, requireRole('station_commander', 'city_commander', 'city_dispatcher', 'dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const stationId = resolveTargetStationId(req);
    const viewParam = typeof req.query.view === 'string' ? req.query.view : 'all';
    const validStatuses = Object.keys(ASSIGNMENT_TRANSITIONS);
    const status =
      typeof req.query.status === 'string' && validStatuses.includes(req.query.status)
        ? (req.query.status as AssignmentStatus)
        : undefined;
    res.json(
      StationPortalService.listStationAssignments(stationId, {
        status,
        view: ['active', 'pending', 'history', 'all'].includes(viewParam) ? (viewParam as any) : 'all',
        limit: req.query.limit ? Number(req.query.limit) : 150
      })
    );
  } catch (error) {
    return handleApiError(res, error, 'Failed to load station assignments.');
  }
});

// GET /api/station/personnel — Officers, teams, facilities & availability classification
router.get('/station/personnel', authenticateJWT, requireRole('station_commander', 'city_commander', 'city_dispatcher', 'dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const stationId = resolveTargetStationId(req);
    res.json(StationPortalService.listStationPersonnel(stationId));
  } catch (error) {
    return handleApiError(res, error, 'Failed to load station personnel.');
  }
});

// GET /api/station/evidence — Station-scoped incident evidence & custody metadata
router.get('/station/evidence', authenticateJWT, requireRole('station_commander', 'city_commander', 'city_dispatcher', 'dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const stationId = resolveTargetStationId(req);
    res.json({ stationId, items: StationPortalService.listStationEvidence(stationId) });
  } catch (error) {
    return handleApiError(res, error, 'Failed to load station evidence.');
  }
});

// POST /api/station/incidents/:id/notes — Append audited station operational report/note to incident timeline
router.post('/station/incidents/:id/notes', authenticateJWT, requireRole('station_commander', 'city_commander', 'city_dispatcher', 'dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const stationId = resolveTargetStationId(req);
    const note = typeof req.body?.note === 'string' ? req.body.note : '';
    const record = StationPortalService.appendOperationalNote(
      stationId,
      req.params.id,
      { id: req.user.id, name: req.user.name, role: req.user.role },
      note,
      req.ip || null
    );
    const updatedIncident = IncidentService.getIncidentById(req.params.id);
    const socketManager = req.app.get('socketManager');
    if (updatedIncident && socketManager) {
      emitScopedEvent(
        socketManager,
        'timeline:updated',
        {
          districtId: updatedIncident.districtId,
          cityId: updatedIncident.cityId,
          policeStationId: stationId
        },
        { incidentId: updatedIncident.id }
      );
      broadcastIncidentToHierarchy(socketManager, updatedIncident);
    }
    res.status(201).json({ success: true, entry: record });
  } catch (error) {
    return handleApiError(res, error, 'Failed to append station operational note.');
  }
});

// GET /api/station/users — List personnel assigned to this police station
router.get('/station/users', authenticateJWT, requireRole('station_commander', 'city_commander', 'dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const stationId = resolveTargetStationId(req);
    res.json({ stationId, users: StationPortalService.listStationUsers(stationId) });
  } catch (error) {
    return handleApiError(res, error, 'Failed to list station personnel accounts.');
  }
});

// POST /api/station/users — Role-bounded creation of Field Officer inside own police station
router.post('/station/users', authenticateJWT, requireRole('station_commander', 'city_commander', 'dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const stationId = resolveTargetStationId(req);
    const user = StationPortalService.createStationOfficer(
      stationId,
      { id: req.user.id, name: req.user.name, role: req.user.role },
      req.body || {},
      req.ip || null
    );
    res.status(201).json({ success: true, user });
  } catch (error) {
    return handleApiError(res, error, 'Failed to create station officer account.');
  }
});

// PATCH /api/station/users/:userId — Activate/deactivate or update Field Officer strictly inside own station
router.patch('/station/users/:userId', authenticateJWT, requireRole('station_commander', 'city_commander', 'dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const stationId = resolveTargetStationId(req);
    const user = StationPortalService.updateStationOfficer(
      stationId,
      req.params.userId,
      { id: req.user.id, name: req.user.name, role: req.user.role },
      req.body || {},
      req.ip || null
    );
    res.json({ success: true, user });
  } catch (error) {
    return handleApiError(res, error, 'Failed to update station officer account.');
  }
});

// GET /api/station/settings — Station profile & operational settings
router.get('/station/settings', authenticateJWT, requireRole('station_commander', 'city_commander', 'city_dispatcher', 'dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const stationId = resolveTargetStationId(req);
    const station = StationPortalService.getStationProfile(stationId);
    const settings = StationPortalService.getStationSettings(stationId);
    res.json({ station, settings });
  } catch (error) {
    return handleApiError(res, error, 'Failed to load station settings.');
  }
});

// PATCH /api/station/settings — Update station operational settings
router.patch('/station/settings', authenticateJWT, requireRole('station_commander', 'city_commander', 'dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const stationId = resolveTargetStationId(req);
    const settings = StationPortalService.updateStationSettings(
      stationId,
      { id: req.user.id, name: req.user.name, role: req.user.role },
      req.body || {},
      req.ip || null
    );
    res.json({ success: true, settings });
  } catch (error) {
    return handleApiError(res, error, 'Failed to update station settings.');
  }
});

// GET /api/station/audit-logs — Strictly station-scoped immutable audit logs
router.get('/station/audit-logs', authenticateJWT, requireRole('station_commander', 'city_commander', 'dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const stationId = resolveTargetStationId(req);
    const limit = req.query.limit ? Number(req.query.limit) : 80;
    const items = StationPortalService.getStationAuditLogs(stationId, limit);
    res.json({ stationId, immutable: true, items });
  } catch (error) {
    return handleApiError(res, error, 'Failed to load station audit logs.');
  }
});

// =========================================================================
// PROMPT 12 PART B: HERO RECEIVER HEALTH & DIAGNOSTICS BRIDGE (/api/receiver/*)
// =========================================================================

// GET /api/receiver/health — Authenticated gateway health & reachability check
router.get('/receiver/health', authenticateGatewayOnly, (req: AuthenticatedRequest, res: Response) => {
  try {
    const rawDeviceId = req.headers['x-hero-device-id'] || req.query.deviceId;
    const deviceId = typeof rawDeviceId === 'string' && rawDeviceId.trim() ? rawDeviceId.trim() : null;
    if (deviceId) {
      ReceiverTelemetryService.touchHealthCheck(deviceId);
    }
    res.json({
      ok: true,
      reachable: true,
      gatewayAuthorized: true,
      ingestionReady: true,
      deviceId,
      serverTime: Date.now()
    });
  } catch (error) {
    return handleApiError(res, error, 'Receiver health check failed.');
  }
});

// POST /api/receiver/heartbeat — Persist sanitized Receiver device capture/relay/queue telemetry
router.post('/receiver/heartbeat', authenticateGatewayOnly, (req: AuthenticatedRequest, res: Response) => {
  try {
    const headerDeviceId = typeof req.headers['x-hero-device-id'] === 'string' ? req.headers['x-hero-device-id'].trim() : '';
    const bodyDeviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId.trim() : '';
    const deviceId = headerDeviceId || bodyDeviceId;
    if (!deviceId) {
      return res.status(400).json({ error: 'deviceId or x-hero-device-id header is required.' });
    }
    if (headerDeviceId && bodyDeviceId && headerDeviceId !== bodyDeviceId) {
      return res.status(403).json({ error: 'Forbidden: Receiver device ID mismatch.' });
    }
    const record = ReceiverTelemetryService.recordHeartbeat({
      ...(req.body || {}),
      deviceId
    });
    res.json({ ok: true, device: record });
  } catch (error) {
    return handleApiError(res, error, 'Failed to record receiver heartbeat.');
  }
});

// GET /api/receiver/diagnostics — Device-scoped redacted logs for gateway, or fleet overview for authorized oversight
router.get('/receiver/diagnostics', authenticateGatewayOrPermission('audit:view'), (req: AuthenticatedRequest, res: Response) => {
  try {
    if (req.isGatewayClient) {
      const headerDeviceId = typeof req.headers['x-hero-device-id'] === 'string' ? req.headers['x-hero-device-id'].trim() : '';
      const queryDeviceId = typeof req.query.deviceId === 'string' ? req.query.deviceId.trim() : '';
      const deviceId = headerDeviceId || queryDeviceId;
      if (!deviceId) {
        return res.status(400).json({ error: 'x-hero-device-id header or deviceId is required.' });
      }
      if (headerDeviceId && queryDeviceId && headerDeviceId !== queryDeviceId) {
        return res.status(403).json({ error: 'Forbidden: Receiver device cannot inspect diagnostics for another device.' });
      }
      const limit = req.query.limit ? Number(req.query.limit) : 80;
      return res.json(ReceiverTelemetryService.getDiagnosticsForDevice(deviceId, limit));
    }

    if (!req.user || (req.user.role !== 'state_admin' && req.user.role !== 'dispatcher')) {
      return res.status(403).json({ error: 'Forbidden: Requires State Command or District oversight permission.' });
    }
    const limit = req.query.limit ? Number(req.query.limit) : 80;
    return res.json(ReceiverTelemetryService.listFleetDiagnostics(limit));
  } catch (error) {
    return handleApiError(res, error, 'Failed to load receiver diagnostics.');
  }
});

// GET /api/messages/:id/receipts — Per-device / per-officer delivery status breakdown for broadcasts & messages (R3.2)
router.get(
  '/messages/:id/receipts',
  authenticateJWT,
  requireRole('state_admin', 'dispatcher', 'city_commander', 'city_dispatcher', 'station_commander'),
  (req: AuthenticatedRequest, res: Response) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
    try {
      const scope = resolveRequestScope(req);
      const msg = db
        .prepare(
          `SELECT id, sender_id as senderId, district_id as districtId, city_id as cityId,
                  police_station_id as policeStationId, is_broadcast as isBroadcast, timestamp
           FROM messages WHERE id = ?`
        )
        .get(req.params.id) as
        | {
            id: string;
            senderId: string;
            districtId: string;
            cityId: string | null;
            policeStationId: string | null;
            isBroadcast: number;
            timestamp: number;
          }
        | undefined;

      if (!msg) {
        return res.status(404).json({ error: 'Message not found.' });
      }
      if (req.user.role !== 'state_admin' && msg.districtId !== scope.districtId) {
        return res.status(403).json({ error: 'Forbidden: Cross-district receipt access denied.' });
      }
      if (isCityRole(req.user.role) && msg.cityId && msg.cityId !== scope.cityId) {
        return res.status(403).json({ error: 'Forbidden: Cross-city receipt access denied.' });
      }
      if (req.user.role === 'station_commander' && msg.policeStationId && msg.policeStationId !== scope.policeStationId) {
        return res.status(403).json({ error: 'Forbidden: Cross-station receipt access denied.' });
      }

      const offConds = ["u.role = 'officer'", 'COALESCE(u.account_active, 1) = 1', 'u.district_id = ?'];
      const offParams: any[] = [msg.districtId];
      if (msg.policeStationId) {
        offConds.push('u.police_station_id = ?');
        offParams.push(msg.policeStationId);
      } else if (msg.cityId) {
        offConds.push('(u.city_id = ? OR ps.city_id = ?)');
        offParams.push(msg.cityId, msg.cityId);
      }

      const rows = db
        .prepare(
          `SELECT u.id as userId, u.name, u.badge_number as badgeNumber,
                  u.police_station_id as policeStationId, ps.name as policeStationName,
                  u.status as officerStatus,
                  mr.status as receiptStatus, mr.delivered_at as deliveredAt, mr.read_at as readAt
           FROM users u
           LEFT JOIN police_stations ps ON u.police_station_id = ps.id
           LEFT JOIN message_receipts mr ON mr.message_id = ? AND mr.user_id = u.id
           WHERE ${offConds.join(' AND ')}
           ORDER BY ps.name ASC, u.name ASC`
        )
        .all(msg.id, ...offParams) as Array<{
        userId: string;
        name: string;
        badgeNumber: string;
        policeStationId: string | null;
        policeStationName: string | null;
        officerStatus: string | null;
        receiptStatus: 'delivered' | 'read' | null;
        deliveredAt: number | null;
        readAt: number | null;
      }>;

      const socketManager = req.app.get('socketManager');
      const io = socketManager ? socketManager.getIO() : null;

      let pending = 0;
      let delivered = 0;
      let read = 0;

      const recipients = rows.map((r) => {
        const room = io?.sockets?.adapter?.rooms?.get(`user:${r.userId}`);
        const online = Boolean(room && room.size > 0);
        const status: 'pending' | 'delivered' | 'read' = r.receiptStatus === 'read'
          ? 'read'
          : r.receiptStatus === 'delivered'
            ? 'delivered'
            : 'pending';
        if (status === 'read') read++;
        else if (status === 'delivered') delivered++;
        else pending++;

        return {
          userId: r.userId,
          name: r.name,
          badgeNumber: r.badgeNumber,
          policeStationId: r.policeStationId,
          policeStationName: r.policeStationName,
          status,
          deliveredAt: r.deliveredAt || null,
          readAt: r.readAt || null,
          online
        };
      });

      return res.json({
        messageId: msg.id,
        isBroadcast: Boolean(msg.isBroadcast),
        summary: {
          total: recipients.length,
          pending,
          delivered,
          read
        },
        recipients
      });
    } catch (error) {
      return handleApiError(res, error, 'Failed to fetch broadcast delivery receipts.');
    }
  }
);

// POST /api/messages/:id/ack — Field device delivery ACK (marks per-device status = 'delivered') (R3.2)
router.post('/messages/:id/ack', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const scope = resolveRequestScope(req);
    const msg = db
      .prepare('SELECT id, sender_id as senderId, district_id as districtId FROM messages WHERE id = ?')
      .get(req.params.id) as { id: string; senderId: string; districtId: string } | undefined;

    if (!msg) return res.status(404).json({ error: 'Message not found.' });
    if (req.user.role !== 'state_admin' && msg.districtId !== scope.districtId) {
      return res.status(403).json({ error: 'Forbidden: Cross-district ACK denied.' });
    }

    const now = Date.now();
    db.prepare(`
      INSERT INTO message_receipts (message_id, user_id, status, delivered_at, read_at)
      VALUES (?, ?, 'delivered', ?, NULL)
      ON CONFLICT(message_id, user_id) DO UPDATE SET
        delivered_at = COALESCE(message_receipts.delivered_at, excluded.delivered_at)
    `).run(msg.id, req.user.id, now);

    const receiptPayload = {
      id: msg.id,
      userId: req.user.id,
      deliveryStatus: 'delivered' as const,
      deliveredAt: now
    };
    const socketManager = req.app.get('socketManager');
    if (socketManager) {
      const io = socketManager.getIO();
      io.to(`user:${msg.senderId}`).emit('message:receipt', receiptPayload);
      io.to(`district:${msg.districtId}:dispatchers`).emit('message:receipt', receiptPayload);
    }

    return res.json({ success: true, receipt: receiptPayload });
  } catch (error) {
    return handleApiError(res, error, 'Failed to record delivery acknowledgement.');
  }
});

// GET /api/city/reports/after-action.pdf — Downloadable After-Action Report PDF for City Portal (R3.4)
router.get(
  '/city/reports/after-action.pdf',
  authenticateJWT,
  requireRole('city_commander', 'city_dispatcher', 'dispatcher', 'state_admin'),
  requirePermission('incidents:view'),
  (req: AuthenticatedRequest, res: Response) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
    try {
      const scope = resolveRequestScope(req);
      const fromTs = req.query.fromTs ? Number(req.query.fromTs) : undefined;
      const toTs = req.query.toTs ? Number(req.query.toTs) : undefined;
      const cityRow = scope.cityId
        ? (db.prepare('SELECT name FROM cities WHERE id = ?').get(scope.cityId) as { name: string } | undefined)
        : undefined;
      const scopeTitle = cityRow?.name ? `City: ${cityRow.name}` : `District: ${scope.districtId}`;

      const { buffer, incidentCount } = AfterActionPdfService.generateAfterActionPdf({
        scopeTitle,
        districtId: scope.districtId,
        cityId: scope.cityId,
        fromTs,
        toTs,
        generatedByName: req.user.name,
        generatedByRole: req.user.role
      });

      AuditService.log(
        req.user.id,
        `Exported After-Action Report PDF (${scopeTitle}, incidents=${incidentCount})`,
        req.ip || null,
        scope.districtId,
        { cityId: scope.cityId, category: 'export' }
      );

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="hero-after-action-city-${scope.cityId || scope.districtId}-${Date.now()}.pdf"`
      );
      return res.status(200).send(buffer);
    } catch (error) {
      return handleApiError(res, error, 'Failed to generate city after-action PDF report.');
    }
  }
);

// GET /api/district/reports/after-action.pdf — Downloadable After-Action Report PDF for District Portal (R3.4)
router.get(
  '/district/reports/after-action.pdf',
  authenticateJWT,
  requireRole('dispatcher', 'state_admin'),
  (req: AuthenticatedRequest, res: Response) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
    try {
      const scope = resolveRequestScope(req);
      const fromTs = req.query.fromTs ? Number(req.query.fromTs) : undefined;
      const toTs = req.query.toTs ? Number(req.query.toTs) : undefined;
      const cityId = typeof req.query.cityId === 'string' && req.query.cityId !== 'all' ? req.query.cityId.trim() : null;
      const distRow = db.prepare('SELECT name FROM districts WHERE id = ?').get(scope.districtId) as
        | { name: string }
        | undefined;
      const scopeTitle = `District: ${distRow?.name || scope.districtId}`;

      const { buffer, incidentCount } = AfterActionPdfService.generateAfterActionPdf({
        scopeTitle,
        districtId: scope.districtId,
        cityId,
        fromTs,
        toTs,
        generatedByName: req.user.name,
        generatedByRole: req.user.role
      });

      AuditService.log(
        req.user.id,
        `Exported After-Action Report PDF (${scopeTitle}, incidents=${incidentCount})`,
        req.ip || null,
        scope.districtId,
        { category: 'export' }
      );

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="hero-after-action-district-${scope.districtId}-${Date.now()}.pdf"`
      );
      return res.status(200).send(buffer);
    } catch (error) {
      return handleApiError(res, error, 'Failed to generate district after-action PDF report.');
    }
  }
);

// GET /api/station/reports/after-action.pdf — Downloadable After-Action Report PDF for Station Portal (R3.4)
router.get(
  '/station/reports/after-action.pdf',
  authenticateJWT,
  requireRole('station_commander', 'city_commander', 'city_dispatcher', 'dispatcher', 'state_admin'),
  (req: AuthenticatedRequest, res: Response) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
    try {
      const scope = resolveRequestScope(req);
      const requestedStation =
        req.user.role === 'station_commander'
          ? req.user.policeStationId || null
          : typeof req.query.policeStationId === 'string' && req.query.policeStationId.trim()
            ? req.query.policeStationId.trim()
            : scope.policeStationId || null;

      if (!requestedStation) {
        return res.status(400).json({ error: 'policeStationId is required for station after-action report.' });
      }
      const stationRow = db
        .prepare('SELECT id, name, district_id as districtId, city_id as cityId FROM police_stations WHERE id = ?')
        .get(requestedStation) as { id: string; name: string; districtId: string; cityId?: string | null } | undefined;
      if (!stationRow) {
        return res.status(404).json({ error: 'Police station not found.' });
      }
      if (req.user.role !== 'state_admin' && stationRow.districtId !== scope.districtId) {
        return res.status(403).json({ error: 'Forbidden: Station belongs to another district.' });
      }
      if (req.user.role === 'station_commander' && stationRow.id !== req.user.policeStationId) {
        return res.status(403).json({ error: 'Forbidden: Cross-station report denied.' });
      }

      const fromTs = req.query.fromTs ? Number(req.query.fromTs) : undefined;
      const toTs = req.query.toTs ? Number(req.query.toTs) : undefined;
      const scopeTitle = `Station: ${stationRow.name}`;

      const { buffer, incidentCount } = AfterActionPdfService.generateAfterActionPdf({
        scopeTitle,
        districtId: stationRow.districtId,
        cityId: stationRow.cityId || null,
        policeStationId: stationRow.id,
        fromTs,
        toTs,
        generatedByName: req.user.name,
        generatedByRole: req.user.role
      });

      AuditService.log(
        req.user.id,
        `Exported After-Action Report PDF (${scopeTitle}, incidents=${incidentCount})`,
        req.ip || null,
        stationRow.districtId,
        { category: 'export', targetId: stationRow.id }
      );

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="hero-after-action-station-${stationRow.id}-${Date.now()}.pdf"`
      );
      return res.status(200).send(buffer);
    } catch (error) {
      return handleApiError(res, error, 'Failed to generate station after-action PDF report.');
    }
  }
);

// GET /api/r2/triage — Read-only R2 priority ranking, duplicate flagging (<= 200 m & 10 min), and optimal unit pairing
router.get(
  '/r2/triage',
  authenticateJWT,
  requirePermission('incidents:dispatch'),
  (req: AuthenticatedRequest, res: Response) => {
    try {
      const scope = resolveRequestScope(req);
      const triage = R2PriorityService.triageScope(scope);
      return res.json(triage);
    } catch (error) {
      return handleApiError(res, error, 'Failed to compute R2 priority triage.');
    }
  }
);

// POST /api/r2/simulate — 30-incident / 6-unit FCFS vs R2 allocation benchmark simulation
router.post(
  '/r2/simulate',
  authenticateJWT,
  requirePermission('incidents:dispatch'),
  (req: AuthenticatedRequest, res: Response) => {
    try {
      resolveRequestScope(req);
      const rawIncidents = req.body?.incidentCount;
      const rawUnits = req.body?.unitCount;
      const rawSeed = req.body?.seed;

      if (
        rawIncidents !== undefined &&
        (!Number.isFinite(Number(rawIncidents)) || Number(rawIncidents) < 6 || Number(rawIncidents) > 120)
      ) {
        return res.status(400).json({ error: 'incidentCount must be a number between 6 and 120.' });
      }
      if (
        rawUnits !== undefined &&
        (!Number.isFinite(Number(rawUnits)) || Number(rawUnits) < 2 || Number(rawUnits) > 30)
      ) {
        return res.status(400).json({ error: 'unitCount must be a number between 2 and 30.' });
      }
      if (rawSeed !== undefined && !Number.isFinite(Number(rawSeed))) {
        return res.status(400).json({ error: 'seed must be a finite number.' });
      }

      const result = R2PriorityService.runSimulation({
        incidentCount: rawIncidents !== undefined ? Number(rawIncidents) : 30,
        unitCount: rawUnits !== undefined ? Number(rawUnits) : 6,
        seed: rawSeed !== undefined ? Number(rawSeed) : 42
      });
      return res.json(result);
    } catch (error) {
      return handleApiError(res, error, 'Failed to run R2 allocation simulation.');
    }
  }
);

export default router;
