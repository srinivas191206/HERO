import express, { Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import db, { getActiveDistrictId, setActiveDistrictId } from '../config/db';
import { authenticateJWT, authenticateGatewayOrJWT, AuthenticatedRequest, requireRole } from '../middleware/authMiddleware';
import { IncidentService } from '../services/incident/IncidentService';
import { DeviceService } from '../services/device/DeviceService';
import { HeuristicRecommendationService } from '../services/recommendations/HeuristicRecommendationService';
import { AuditService } from '../services/audit/AuditService';
import { CloudSyncService } from '../services/sync/CloudSyncService';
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

function resolveDistrictScope(req: AuthenticatedRequest): string {
  if (req.user?.role === 'state_admin' || req.user?.role === 'dispatcher') {
    if (typeof req.query.districtId === 'string' && req.query.districtId) {
      return req.query.districtId;
    }
    if (typeof req.body?.districtId === 'string' && req.body.districtId) {
      return req.body.districtId;
    }
  }
  return req.user?.districtId || getActiveDistrictId();
}

/**
 * Emits an incident update (and optional SOS / escalation alert) simultaneously
 * to State HQ, District Command (global + dispatchers), and the matched Police Station.
 */
function broadcastIncidentToHierarchy(
  socketManager: any,
  incident: any,
  options?: { emitReceived?: boolean; emitEscalated?: boolean }
): void {
  if (!socketManager || !incident) return;
  const io = socketManager.getIO();
  const targetDistrictId = incident.districtId || getActiveDistrictId();
  const stationId = incident.policeStationId || null;

  const incPayload = {
    incidentId: incident.id,
    alertId: incident.id,
    districtId: targetDistrictId,
    policeStationId: stationId,
    policeStationName: incident.policeStationName || null,
    assigneeId: incident.assigneeId || null,
    status: incident.status,
    verificationStatus: incident.verificationStatus,
    incident
  };

  if (options?.emitReceived) {
    io.to(`district:${targetDistrictId}:global`).emit('sos:received', incPayload);
    io.to(`district:${targetDistrictId}:dispatchers`).emit('sos:received', incPayload);
    if (stationId) io.to(`station:${stationId}`).emit('sos:received', incPayload);
    io.to('state_admins').emit('sos:received', incPayload);
  }

  if (options?.emitEscalated) {
    io.to('state_admins').emit('sos:escalated', incPayload);
    io.to(`district:${targetDistrictId}:dispatchers`).emit('sos:escalated', incPayload);
    if (stationId) io.to(`station:${stationId}`).emit('sos:escalated', incPayload);
  }

  io.to(`district:${targetDistrictId}:global`).emit('incident:updated', incPayload);
  io.to(`district:${targetDistrictId}:dispatchers`).emit('incident:updated', incPayload);
  if (stationId) io.to(`station:${stationId}`).emit('incident:updated', incPayload);
  io.to('state_admins').emit('incident:updated', incPayload);
}

function resolveStationScope(req: AuthenticatedRequest): string | undefined {
  if (req.user?.role === 'station_commander') {
    return req.user.policeStationId || undefined;
  }
  if (typeof req.query.policeStationId === 'string' && req.query.policeStationId.trim()) {
    return req.query.policeStationId.trim();
  }
  if (typeof req.body?.policeStationId === 'string' && req.body.policeStationId.trim()) {
    return req.body.policeStationId.trim();
  }
  return undefined;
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
  policeStationId?: string | null;
  actorId: string | null;
  ipAddress: string | null;
}) {
  const { districtId, count, prefix, defaultPin = 'police', policeStationId = null, actorId, ipAddress } = options;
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
    INSERT INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, police_station_id, last_heartbeat)
    VALUES (?, ?, ?, ?, 'officer', 'Offline', 100, ?, ?, ?, ?)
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

      insertUser.run(id, badgeNumber, pinHash, name, team.id, districtId, policeStationId, now);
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

// GET /api/officers
router.get('/officers', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  try {
    const districtId = resolveDistrictScope(req);
    const stationId = resolveStationScope(req);
    const officers = (stationId
      ? db.prepare(`
          SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.status, u.battery,
                 u.team_id as teamId, t.name as teamName, u.district_id as districtId,
                 u.police_station_id as policeStationId, ps.name as policeStationName,
                 u.last_heartbeat as lastHeartbeat
          FROM users u
          LEFT JOIN teams t ON u.team_id = t.id
          LEFT JOIN police_stations ps ON u.police_station_id = ps.id
          WHERE u.role = 'officer' AND u.district_id = ? AND u.police_station_id = ?
        `).all(districtId, stationId)
      : db.prepare(`
          SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.status, u.battery,
                 u.team_id as teamId, t.name as teamName, u.district_id as districtId,
                 u.police_station_id as policeStationId, ps.name as policeStationName,
                 u.last_heartbeat as lastHeartbeat
          FROM users u
          LEFT JOIN teams t ON u.team_id = t.id
          LEFT JOIN police_stations ps ON u.police_station_id = ps.id
          WHERE u.role = 'officer' AND u.district_id = ?
        `).all(districtId)) as any[];

    const latestGpsStmt = db.prepare(`
      SELECT latitude, longitude, heading, speed, accuracy, network_quality as networkQuality, timestamp
      FROM gps_logs
      WHERE officer_id = ?
      ORDER BY timestamp DESC
      LIMIT 1
    `);

    const officersWithLocation = officers.map(off => ({
      ...off,
      location: latestGpsStmt.get(off.id) || null
    }));

    res.json(officersWithLocation);
  } catch (error) {
    console.error('Error fetching officers:', error);
    res.status(500).json({ error: 'Database query failed.' });
  }
});

// POST /api/officers (Add single officer or station commander from District Command / Station Portal)
router.post('/officers', authenticateJWT, requireRole('dispatcher', 'station_commander', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  const { badgeNumber, name, pin, teamId, role: reqRole } = req.body;
  if (!badgeNumber || !name) {
    return res.status(400).json({ error: 'Badge number and officer name are required.' });
  }

  try {
    const districtId = resolveDistrictScope(req);
    const policeStationId = resolveStationScope(req) || null;
    const assignedRole =
      (req.user?.role === 'dispatcher' || req.user?.role === 'state_admin') && reqRole === 'station_commander'
        ? 'station_commander'
        : 'officer';
    const cleanBadge = String(badgeNumber).trim();
    const effectivePin = String(pin || 'police').trim();
    const id = `u_${crypto.randomUUID().slice(0, 8)}`;
    const pinHash = bcrypt.hashSync(effectivePin, 10);

    db.prepare(`
      INSERT INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, police_station_id, last_heartbeat)
      VALUES (?, ?, ?, ?, ?, 'Offline', 100, ?, ?, ?, ?)
    `).run(id, cleanBadge, pinHash, String(name).trim(), assignedRole, teamId || null, districtId, policeStationId, Date.now());

    AuditService.log(req.user?.id || null, `Added ${assignedRole} ${name} (${cleanBadge}) to district ${districtId}${policeStationId ? ` station ${policeStationId}` : ''}`, req.ip || null, districtId);

    // Best-effort cloud sync if online
    CloudSyncService.syncNow(districtId).catch(() => {});

    res.status(201).json({
      id,
      badgeNumber: cleanBadge,
      name: String(name).trim(),
      pin: effectivePin,
      role: assignedRole,
      teamId: teamId || null,
      districtId,
      policeStationId,
      status: 'Offline'
    });
  } catch (error: any) {
    if (error?.message?.includes('UNIQUE')) {
      return res.status(409).json({ error: 'Badge number already exists.' });
    }
    console.error('Error adding officer:', error);
    res.status(500).json({ error: 'Failed to add officer.' });
  }
});

// POST /api/officers/batch (Generate N officer credentials with default PIN 'police')
router.post('/officers/batch', authenticateJWT, requireRole('dispatcher', 'station_commander', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  const count = Number(req.body?.count);
  const prefix = typeof req.body?.prefix === 'string' && req.body.prefix.trim() ? req.body.prefix.trim() : undefined;
  const defaultPin = typeof req.body?.defaultPin === 'string' && req.body.defaultPin.trim() ? req.body.defaultPin.trim() : 'police';

  if (!Number.isInteger(count) || count < 1 || count > 50) {
    return res.status(400).json({ error: 'Officer deployment count must be an integer between 1 and 50.' });
  }

  try {
    const districtId = resolveDistrictScope(req);
    const policeStationId = resolveStationScope(req) || null;
    const created = generateSequentialOfficers({
      districtId,
      count,
      prefix,
      defaultPin,
      policeStationId,
      actorId: req.user?.id || null,
      ipAddress: req.ip || null
    });

    // Best-effort sync up to Supabase if internet is available
    CloudSyncService.syncNow(districtId).catch(() => {});

    res.status(201).json({ success: true, districtId, policeStationId, created });
  } catch (error: any) {
    console.error('Error batch deploying officers:', error);
    res.status(500).json({ error: error?.message || 'Failed to batch deploy officers.' });
  }
});

// GET /api/teams
router.get('/teams', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  try {
    const districtId = resolveDistrictScope(req);
    const teams = db.prepare('SELECT id, name, description, color, district_id as districtId FROM teams WHERE district_id = ?').all(districtId);
    res.json(teams);
  } catch (error) {
    console.error('Error fetching teams:', error);
    res.status(500).json({ error: 'Database query failed.' });
  }
});

// GET /api/incidents
router.get('/incidents', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  try {
    const districtId = resolveDistrictScope(req);
    const stationId = resolveStationScope(req);
    const incidents = IncidentService.getActiveIncidents(districtId, stationId);
    res.json(incidents);
  } catch (error) {
    console.error('Error fetching incidents:', error);
    res.status(500).json({ error: 'Database query failed.' });
  }
});

// GET /api/incidents/sos-queue (Accessible to Receiver SMS Gateway & Dispatcher/Admin)
router.get('/incidents/sos-queue', authenticateGatewayOrJWT, (_req: AuthenticatedRequest, res: Response) => {
  try {
    const allOpen = IncidentService.getActiveIncidents();
    const sosOnly = allOpen.filter(
      inc => inc.priority === 'P1' && (inc.id.startsWith('safewalk') || inc.title.toLowerCase().includes('safewalk'))
    );
    res.json(sosOnly.length > 0 ? sosOnly : allOpen.filter(inc => inc.priority === 'P1'));
  } catch (error) {
    console.error('Error fetching SOS receiver queue:', error);
    res.status(500).json({ error: 'Database query failed.' });
  }
});

// POST /api/incidents
router.post('/incidents', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });

  const { title, description, priority, lat, lng } = req.body;
  if (!title || !priority || !['P1', 'P2', 'P3', 'P4'].includes(priority)) {
    return res.status(400).json({ error: 'Valid title and priority (P1-P4) are required.' });
  }

  try {
    const districtId = resolveDistrictScope(req);
    const incident = IncidentService.createIncident(
      title,
      description || '',
      priority,
      req.user.id,
      lat ?? null,
      lng ?? null,
      districtId
    );

    const socketManager = req.app.get('socketManager');
    if (socketManager) {
      const eventPayload = {
        incidentId: incident.id,
        districtId,
        policeStationId: incident.policeStationId || null,
        policeStationName: incident.policeStationName || null,
        status: incident.status,
        incident
      };
      socketManager.getIO().to(`district:${districtId}:global`).emit('incident:updated', eventPayload);
      if (incident.policeStationId) {
        socketManager.getIO().to(`station:${incident.policeStationId}`).emit('incident:updated', eventPayload);
      }
      socketManager.getIO().to('state_admins').emit('incident:updated', eventPayload);
    }

    res.status(201).json(incident);
  } catch (error) {
    console.error('Error creating incident:', error);
    res.status(500).json({ error: 'Failed to record incident.' });
  }
});

// POST /api/incidents/sos-ping (SafeWalk Citizen direct HTTPS or Android SMS Gateway auto-relay)
router.post('/incidents/sos-ping', authenticateGatewayOrJWT, (req: AuthenticatedRequest, res: Response) => {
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
      capturedAt,
      idempotencyKey,
      timestamp,
      status,
      districtId
    });

    const targetDistrictId = result.incident.districtId || getActiveDistrictId();
    const socketManager = req.app.get('socketManager');
    if (socketManager && !result.deduplicated) {
      const io = socketManager.getIO();
      const incPayload = {
        incidentId: result.incident.id,
        alertId: result.incident.id,
        districtId: targetDistrictId,
        status: result.incident.status,
        incident: result.incident,
        isStop: result.isStop
      };

      if (result.created) {
        const sosPayload = {
          incidentId: result.incident.id,
          alertId: result.incident.id,
          districtId: targetDistrictId,
          officerId: result.incident.reporterId,
          officerName: `SafeWalk Citizen (${result.incident.reporterId})`,
          lat: result.incident.locationLat,
          lng: result.incident.locationLng,
          timestamp: result.incident.timestamp,
          incident: result.incident,
          source: 'safewalk'
        };
        io.to(`district:${targetDistrictId}:global`).emit('sos:received', sosPayload);
        io.to(`district:${targetDistrictId}:dispatchers`).emit('sos:received', sosPayload);
        if (result.incident.policeStationId) {
          io.to(`station:${result.incident.policeStationId}`).emit('sos:received', sosPayload);
        }
        io.to('state_admins').emit('sos:received', sosPayload);
      }

      if (result.autoEscalated) {
        io.to('state_admins').emit('sos:escalated', incPayload);
        io.to(`district:${targetDistrictId}:dispatchers`).emit('sos:escalated', incPayload);
        if (result.incident.policeStationId) {
          io.to(`station:${result.incident.policeStationId}`).emit('sos:escalated', incPayload);
        }
      }

      io.to(`district:${targetDistrictId}:global`).emit('incident:updated', incPayload);
      io.to(`district:${targetDistrictId}:dispatchers`).emit('incident:updated', incPayload);
      if (result.incident.policeStationId) {
        io.to(`station:${result.incident.policeStationId}`).emit('incident:updated', incPayload);
      }
      io.to('state_admins').emit('incident:updated', incPayload);
    }

    res.status(result.created ? 201 : 200).json({
      ok: true,
      acknowledged: true,
      created: result.created,
      deduplicated: Boolean(result.deduplicated),
      incidentId: result.incident.id,
      alertId: result.incident.id,
      districtId: targetDistrictId,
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
router.post('/incidents/:id/verify-call', authenticateGatewayOrJWT, (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { action, districtId, notes } = req.body || {};

  if (!['calling', 'safe', 'no_response', 'escalate'].includes(action)) {
    return res.status(400).json({ error: 'Valid action (calling | safe | no_response | escalate) is required.' });
  }

  try {
    const actorId = req.user?.id || 'gateway_receiver';
    const updated = IncidentService.recordVerificationAction(id, action, actorId, {
      districtId: typeof districtId === 'string' ? districtId : undefined,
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
    console.error('Error recording verification call action:', error);
    res.status(500).json({ error: 'Failed to record verification action.' });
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

// POST /api/incidents/:id/transfer-station (Transfer Incident & SOS Communication directly to a Police Station)
router.post('/incidents/:id/transfer-station', authenticateJWT, requireRole('dispatcher', 'station_commander', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { id } = req.params;
  const { policeStationId, note } = req.body || {};

  if (typeof policeStationId !== 'string' || !policeStationId.trim()) {
    return res.status(400).json({ error: 'Valid target policeStationId is required.' });
  }

  try {
    const existing = IncidentService.getIncidentById(id);
    if (!existing) return res.status(404).json({ error: 'Incident not found.' });
    const targetStation = db.prepare('SELECT id, name, district_id as districtId FROM police_stations WHERE id = ?').get(policeStationId.trim()) as
      | { id: string; name: string; districtId: string }
      | undefined;
    if (!targetStation) return res.status(404).json({ error: 'Target police station not found.' });

    if (req.user.role !== 'state_admin' && targetStation.districtId !== req.user.districtId) {
      return res.status(403).json({ error: 'Forbidden: Cross-district station transfer denied.' });
    }

    const result = IncidentService.transferToPoliceStation(id, policeStationId.trim(), req.user.id, typeof note === 'string' ? note : undefined);
    if (!result) return res.status(404).json({ error: 'Transfer failed.' });

    const socketManager = req.app.get('socketManager');
    if (socketManager) {
      const io = socketManager.getIO();
      const incPayload = {
        incidentId: result.incident.id,
        districtId: result.station.districtId,
        policeStationId: result.station.id,
        policeStationName: result.station.name,
        status: result.incident.status,
        verificationStatus: result.incident.verificationStatus,
        incident: result.incident
      };
      io.to(`station:${result.station.id}`).emit('sos:received', incPayload);
      io.to(`station:${result.station.id}`).emit('incident:updated', incPayload);
      io.to(`station:${result.station.id}`).emit('message:receive', {
        ...result.transferMessage,
        senderName: req.user.name
      });
      io.to(`district:${result.station.districtId}:global`).emit('incident:updated', incPayload);
      io.to(`district:${result.station.districtId}:dispatchers`).emit('message:receive', {
        ...result.transferMessage,
        senderName: req.user.name
      });
      io.to('state_admins').emit('incident:updated', incPayload);
    }

    res.json({ ok: true, ...result });
  } catch (error) {
    console.error('Error transferring incident to police station:', error);
    res.status(500).json({ error: 'Failed to transfer communication to police station.' });
  }
});

// POST /api/incidents/:id/officer-progress (Rescue/Police Officer status progression on assigned SOS)
router.post('/incidents/:id/officer-progress', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { id } = req.params;
  const { stage, notes } = req.body || {};

  if (!['accepted', 'en_route', 'reached', 'rescued'].includes(stage)) {
    return res.status(400).json({ error: 'Valid stage (accepted | en_route | reached | rescued) is required.' });
  }

  try {
    const existing = IncidentService.getIncidentById(id);
    if (!existing) return res.status(404).json({ error: 'Incident not found.' });
    if (
      req.user.role === 'officer' &&
      existing.assigneeId &&
      existing.assigneeId !== req.user.id &&
      (!existing.assignedTeamId || existing.assignedTeamId !== req.user.teamId)
    ) {
      return res.status(403).json({ error: 'Forbidden: SOS assigned to another unit.' });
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
router.post('/incidents/receiver-sync', authenticateGatewayOrJWT, (req: AuthenticatedRequest, res: Response) => {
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
router.post('/admin/share-sos', authenticateGatewayOrJWT, (req: AuthenticatedRequest, res: Response) => {
  const body = req.body || {};
  const alertId = typeof body.alertId === 'string' ? body.alertId.trim() : '';
  if (!alertId) {
    return res.status(400).json({ error: 'Valid alertId is required.' });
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
        districtId: typeof body.districtId === 'string' ? body.districtId : undefined,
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
router.post('/incidents/:id/status', authenticateJWT, requireRole('dispatcher', 'station_commander', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { id } = req.params;
  const { status, reason } = req.body;

  if (!['Open', 'Dispatched', 'Resolved', 'Closed'].includes(status)) {
    return res.status(400).json({ error: 'Invalid status value.' });
  }

  try {
    const existing = IncidentService.getIncidentById(id);
    if (!existing) return res.status(404).json({ error: 'Incident not found.' });
    if (req.user.role !== 'state_admin' && existing.districtId !== req.user.districtId) {
      return res.status(403).json({ error: 'Forbidden: Cross-district incident access denied.' });
    }
    if (req.user.role === 'station_commander' && existing.policeStationId && req.user.policeStationId && existing.policeStationId !== req.user.policeStationId) {
      return res.status(403).json({ error: 'Forbidden: Incident belongs to another police station.' });
    }

    const updated = IncidentService.updateStatus(
      id,
      status,
      req.user.id,
      typeof reason === 'string' ? reason : undefined
    );
    const socketManager = req.app.get('socketManager');
    if (socketManager) {
      const eventPayload = {
        incidentId: id,
        districtId: existing.districtId,
        policeStationId: existing.policeStationId || null,
        status
      };
      socketManager.getIO().to(`district:${existing.districtId}:global`).emit('incident:updated', eventPayload);
      if (existing.policeStationId) {
        socketManager.getIO().to(`station:${existing.policeStationId}`).emit('incident:updated', eventPayload);
      }
      socketManager.getIO().to('state_admins').emit('incident:updated', eventPayload);
    }
    res.json({ success: true, incident: updated });
  } catch (error) {
    console.error('Error updating incident status:', error);
    res.status(500).json({ error: 'Failed to update incident status.' });
  }
});

// GET /api/incidents/:id/recommendations
router.get('/incidents/:id/recommendations', authenticateJWT, requireRole('dispatcher', 'station_commander', 'state_admin'), async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  try {
    const existing = IncidentService.getIncidentById(id);
    if (!existing) return res.status(404).json({ error: 'Incident not found.' });
    if (req.user?.role !== 'state_admin' && existing.districtId !== req.user?.districtId) {
      return res.status(403).json({ error: 'Forbidden: Cross-district access denied.' });
    }
    const recs = await recommendationService.getBackupRecommendations(id);
    res.json(recs);
  } catch (error) {
    console.error('Error generating recommendations:', error);
    res.status(500).json({ error: 'Failed to compile dispatch recommendations.' });
  }
});

// POST /api/incidents/:id/dispatch
router.post('/incidents/:id/dispatch', authenticateJWT, requireRole('dispatcher', 'station_commander', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { assigneeId, teamId } = req.body;

  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  if (!assigneeId) return res.status(400).json({ error: 'Assignee officer ID is required.' });

  try {
    const existing = IncidentService.getIncidentById(id);
    if (!existing) return res.status(404).json({ error: 'Incident not found.' });
    if (req.user.role !== 'state_admin' && existing.districtId !== req.user.districtId) {
      return res.status(403).json({ error: 'Forbidden: Cross-district dispatch denied.' });
    }
    if (req.user.role === 'station_commander' && existing.policeStationId && req.user.policeStationId && existing.policeStationId !== req.user.policeStationId) {
      return res.status(403).json({ error: 'Forbidden: Incident belongs to another police station.' });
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
        status: 'Assigned',
        lastHeartbeat: Date.now()
      };
      const incPayload = {
        incidentId: id,
        districtId: existing.districtId,
        status: 'Dispatched',
        verificationStatus: 'dispatched_rescue',
        assigneeId,
        incident: updated
      };
      socketManager.getIO().to(`district:${existing.districtId}:global`).emit('officer:status_change', statusPayload);
      socketManager.getIO().to('state_admins').emit('officer:status_change', statusPayload);

      socketManager.getIO().to(`district:${existing.districtId}:global`).emit('incident:updated', incPayload);
      if (existing.policeStationId) {
        socketManager.getIO().to(`station:${existing.policeStationId}`).emit('incident:updated', incPayload);
      }
      socketManager.getIO().to('state_admins').emit('incident:updated', incPayload);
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
router.get('/devices', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  try {
    const districtId = resolveDistrictScope(req);
    const devices = db.prepare(`
      SELECT device_id as deviceId, officer_id as officerId, district_id as districtId,
             device_name as deviceName, battery_level as batteryLevel, network_type as networkType,
             firmware_version as firmwareVersion, ip_address as ipAddress, mac_address as macAddress,
             last_sync as lastSync, status
      FROM devices
      WHERE district_id = ?
    `).all(districtId);
    res.json(devices);
  } catch (error) {
    console.error('Error fetching devices:', error);
    res.status(500).json({ error: 'Failed to retrieve device registries.' });
  }
});

// GET /api/audit-logs
router.get('/audit-logs', authenticateJWT, requireRole('dispatcher', 'station_commander', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  try {
    const districtId = resolveDistrictScope(req);
    const logs = AuditService.getRecentLogs(50, districtId);
    res.json(logs);
  } catch (error) {
    console.error('Error fetching audit logs:', error);
    res.status(500).json({ error: 'Failed to query database logs.' });
  }
});

// GET /api/messages
router.get('/messages', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });

  try {
    const districtId = resolveDistrictScope(req);
    const stationId = resolveStationScope(req);
    let messages: any[];

    if (req.user.role === 'station_commander') {
      const mySt = req.user.policeStationId || stationId || '';
      messages = db.prepare(`
        SELECT m.id, m.sender_id as senderId, u.name as senderName,
               m.recipient_id as recipientId, m.team_id as teamId,
               m.district_id as districtId, m.police_station_id as policeStationId,
               ps.name as policeStationName, m.body, m.priority, m.timestamp, m.is_broadcast as isBroadcast
        FROM messages m
        LEFT JOIN users u ON m.sender_id = u.id
        LEFT JOIN police_stations ps ON m.police_station_id = ps.id
        WHERE m.district_id = ?
          AND (m.police_station_id = ? OR m.is_broadcast = 1 OR m.sender_id = ? OR m.recipient_id = ?)
        ORDER BY m.timestamp ASC
      `).all(districtId, mySt, req.user.id, req.user.id) as any[];
    } else if (req.user.role === 'dispatcher' || req.user.role === 'state_admin') {
      messages = (stationId
        ? db.prepare(`
            SELECT m.id, m.sender_id as senderId, u.name as senderName,
                   m.recipient_id as recipientId, m.team_id as teamId,
                   m.district_id as districtId, m.police_station_id as policeStationId,
                   ps.name as policeStationName, m.body, m.priority, m.timestamp, m.is_broadcast as isBroadcast
            FROM messages m
            LEFT JOIN users u ON m.sender_id = u.id
            LEFT JOIN police_stations ps ON m.police_station_id = ps.id
            WHERE m.district_id = ? AND (m.police_station_id = ? OR m.is_broadcast = 1)
            ORDER BY m.timestamp ASC
          `).all(districtId, stationId)
        : db.prepare(`
            SELECT m.id, m.sender_id as senderId, u.name as senderName,
                   m.recipient_id as recipientId, m.team_id as teamId,
                   m.district_id as districtId, m.police_station_id as policeStationId,
                   ps.name as policeStationName, m.body, m.priority, m.timestamp, m.is_broadcast as isBroadcast
            FROM messages m
            LEFT JOIN users u ON m.sender_id = u.id
            LEFT JOIN police_stations ps ON m.police_station_id = ps.id
            WHERE m.district_id = ?
            ORDER BY m.timestamp ASC
          `).all(districtId)) as any[];
    } else {
      messages = db.prepare(`
        SELECT m.id, m.sender_id as senderId, u.name as senderName,
               m.recipient_id as recipientId, m.team_id as teamId,
               m.district_id as districtId, m.police_station_id as policeStationId,
               ps.name as policeStationName, m.body, m.priority, m.timestamp, m.is_broadcast as isBroadcast
        FROM messages m
        LEFT JOIN users u ON m.sender_id = u.id
        LEFT JOIN police_stations ps ON m.police_station_id = ps.id
        WHERE m.district_id = ?
          AND (m.is_broadcast = 1 OR m.sender_id = ? OR m.recipient_id = ?
               OR (m.team_id IS NOT NULL AND m.team_id = ?)
               OR (m.police_station_id IS NOT NULL AND m.police_station_id = ?))
        ORDER BY m.timestamp ASC
      `).all(districtId, req.user.id, req.user.id, req.user.teamId || '', req.user.policeStationId || '') as any[];
    }

    res.json(
      messages.map(m => ({
        ...m,
        isBroadcast: m.isBroadcast === 1
      }))
    );
  } catch (error) {
    console.error('Error fetching messages:', error);
    res.status(500).json({ error: 'Failed to retrieve messages.' });
  }
});

// POST /api/messages (Send message/communication directly to District HQ, Police Station, or Broadcast offline)
router.post('/messages', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
  const { body, policeStationId, recipientId, teamId, isBroadcast, priority } = req.body || {};

  if (typeof body !== 'string' || !body.trim()) {
    return res.status(400).json({ error: 'Message body is required.' });
  }

  try {
    const districtId = resolveDistrictScope(req);
    const id = crypto.randomUUID();
    const timestamp = Date.now();
    const targetStationId = typeof policeStationId === 'string' && policeStationId.trim() ? policeStationId.trim() : null;

    let resolvedRecipientId: string | null = typeof recipientId === 'string' && recipientId.trim() ? recipientId.trim() : null;
    if (resolvedRecipientId === 'hq') {
      const disp = db.prepare("SELECT id FROM users WHERE role = 'dispatcher' AND district_id = ? LIMIT 1").get(districtId) as
        | { id: string }
        | undefined;
      resolvedRecipientId = disp?.id || null;
    }

    const stRow = targetStationId
      ? (db.prepare('SELECT id, name FROM police_stations WHERE id = ?').get(targetStationId) as { id: string; name: string } | undefined)
      : undefined;

    const prio = Number.isFinite(Number(priority)) ? Number(priority) : targetStationId ? 2 : 5;
    const broadcastFlag = Boolean(isBroadcast);

    db.prepare(`
      INSERT INTO messages (id, sender_id, recipient_id, team_id, district_id, police_station_id, body, priority, timestamp, is_broadcast)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, req.user.id, resolvedRecipientId, teamId || null, districtId, targetStationId, body.trim(), prio, timestamp, broadcastFlag ? 1 : 0);

    const created = {
      id,
      senderId: req.user.id,
      senderName: req.user.name,
      recipientId: resolvedRecipientId,
      teamId: teamId || null,
      districtId,
      policeStationId: targetStationId,
      policeStationName: stRow?.name || null,
      body: body.trim(),
      priority: prio,
      timestamp,
      isBroadcast: broadcastFlag
    };

    CloudSyncService.enqueue('message', id, districtId, created);

    const socketManager = req.app.get('socketManager');
    if (socketManager) {
      const io = socketManager.getIO();
      if (broadcastFlag) {
        io.to(`district:${districtId}:global`).emit('message:receive', created);
      } else if (targetStationId) {
        io.to(`station:${targetStationId}`).emit('message:receive', created);
      }
      io.to(`district:${districtId}:dispatchers`).emit('message:receive', created);
    }

    res.status(201).json(created);
  } catch (error) {
    console.error('Error posting message:', error);
    res.status(500).json({ error: 'Failed to deliver message.' });
  }
});

// POST /api/officers/:id/resolve-sos
router.post('/officers/:id/resolve-sos', authenticateJWT, requireRole('dispatcher', 'station_commander', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });

  try {
    const officer = db.prepare('SELECT id, district_id as districtId FROM users WHERE id = ?').get(id) as
      | { id: string; districtId: string }
      | undefined;
    if (!officer) return res.status(404).json({ error: 'Officer not found.' });
    if (req.user.role !== 'state_admin' && officer.districtId !== req.user.districtId) {
      return res.status(403).json({ error: 'Forbidden: Cross-district SOS resolution denied.' });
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
      const statusPayload = {
        userId: id,
        districtId: officer.districtId,
        status: 'Available',
        lastHeartbeat: Date.now()
      };
      socketManager.getIO().to(`district:${officer.districtId}:global`).emit('officer:status_change', statusPayload);
      socketManager.getIO().to('state_admins').emit('officer:status_change', statusPayload);

      for (const inc of openSOSIncidents) {
        const incPayload = {
          incidentId: inc.id,
          districtId: officer.districtId,
          status: 'Resolved'
        };
        socketManager.getIO().to(`district:${officer.districtId}:global`).emit('incident:updated', incPayload);
        socketManager.getIO().to('state_admins').emit('incident:updated', incPayload);
      }
    }

    AuditService.log(req.user.id, `Resolved emergency SOS for officer (ID: ${id})`, req.ip || null, officer.districtId);
    res.json({ success: true, message: 'Emergency SOS resolved successfully.' });
  } catch (error) {
    console.error('Error resolving officer SOS:', error);
    res.status(500).json({ error: 'Failed to resolve emergency SOS.' });
  }
});

// GET /api/evidence
router.get('/evidence', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });

  try {
    const districtId = resolveDistrictScope(req);
    const baseQuery = `
      SELECT e.id, e.officer_id as officerId, u.name as officerName, e.incident_id as incidentId,
             e.district_id as districtId, e.description, e.file_path as filePath, e.hash,
             e.hash_verified as hashVerified, e.location_lat as locationLat, e.location_lng as locationLng, e.timestamp
      FROM evidence e
      LEFT JOIN users u ON e.officer_id = u.id
      WHERE e.district_id = ?
      ${req.user.role === 'officer' ? 'AND e.officer_id = ?' : ''}
      ORDER BY e.timestamp DESC
    `;

    const evidence = (
      req.user.role === 'officer'
        ? db.prepare(baseQuery).all(districtId, req.user.id)
        : db.prepare(baseQuery).all(districtId)
    ) as any[];

    res.json(
      evidence.map(ev => ({
        ...ev,
        hashVerified: ev.hashVerified === 1
      }))
    );
  } catch (error) {
    console.error('Error fetching evidence:', error);
    res.status(500).json({ error: 'Failed to retrieve evidence.' });
  }
});

// POST /api/evidence/:id/verify
router.post('/evidence/:id/verify', authenticateJWT, requireRole('dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  try {
    const ev = db.prepare('SELECT id, file_path as filePath, hash, district_id as districtId FROM evidence WHERE id = ?').get(id) as
      | { id: string; filePath: string; hash: string; districtId: string }
      | undefined;

    if (!ev) return res.status(404).json({ error: 'Evidence record not found.' });
    if (req.user?.role !== 'state_admin' && ev.districtId !== req.user?.districtId) {
      return res.status(403).json({ error: 'Forbidden.' });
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

// GET /api/credentials/directory (District Dispatchers & Police Station Commanders Directory)
router.get('/credentials/directory', authenticateJWT, requireRole('dispatcher', 'station_commander', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  try {
    const defaultPin = process.env.HERO_DEFAULT_PIN || 'police';
    const isState = req.user?.role === 'state_admin';
    const distScope = resolveDistrictScope(req);

    const districtLogins = db.prepare(`
      SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.district_id as districtId,
             d.name as districtName, d.code as districtCode
      FROM users u
      LEFT JOIN districts d ON u.district_id = d.id
      WHERE u.role = 'dispatcher' ${isState ? '' : 'AND u.district_id = ?'}
      ORDER BY d.name ASC, u.badge_number ASC
    `).all(...(isState ? [] : [distScope])) as any[];

    const stationLogins = db.prepare(`
      SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.district_id as districtId,
             u.police_station_id as policeStationId, ps.name as policeStationName, ps.circle_name as circleName,
             d.name as districtName, d.code as districtCode
      FROM users u
      LEFT JOIN police_stations ps ON u.police_station_id = ps.id
      LEFT JOIN districts d ON u.district_id = d.id
      WHERE u.role = 'station_commander' ${isState ? '' : 'AND u.district_id = ?'}
      ORDER BY d.name ASC, ps.name ASC
    `).all(...(isState ? [] : [distScope])) as any[];

    const stationScopeId = req.user?.role === 'station_commander' ? req.user.policeStationId : null;
    const officerLogins = db.prepare(`
      SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.district_id as districtId,
             u.police_station_id as policeStationId, ps.name as policeStationName,
             d.name as districtName, d.code as districtCode
      FROM users u
      LEFT JOIN police_stations ps ON u.police_station_id = ps.id
      LEFT JOIN districts d ON u.district_id = d.id
      WHERE u.role = 'officer' ${stationScopeId ? 'AND u.police_station_id = ?' : isState ? '' : 'AND u.district_id = ?'}
      ORDER BY d.name ASC, ps.name ASC, u.badge_number ASC
    `).all(...(stationScopeId ? [stationScopeId] : isState ? [] : [distScope])) as any[];

    res.json({
      defaultPin,
      districtDispatchers: districtLogins.map(r => ({ ...r, defaultPin })),
      stationCommanders: stationLogins.map(r => ({ ...r, defaultPin })),
      officers: officerLogins.map(r => ({ ...r, defaultPin }))
    });
  } catch (error) {
    console.error('Error fetching credentials directory:', error);
    res.status(500).json({ error: 'Failed to load credentials directory.' });
  }
});

// GET /api/police-stations
router.get('/police-stations', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  try {
    const districtId = resolveDistrictScope(req);
    const stationScopeId = req.user?.role === 'station_commander' ? req.user.policeStationId : undefined;
    const circle = typeof req.query.circle === 'string' && req.query.circle.trim() ? req.query.circle.trim().toLowerCase() : null;
    const search = typeof req.query.search === 'string' && req.query.search.trim() ? req.query.search.trim().toLowerCase() : null;

    const stations = (stationScopeId
      ? db.prepare(`
          SELECT ps.id, ps.code, ps.name, ps.district_id as districtId,
                 ps.division_name as divisionName, ps.subdivision_name as subdivisionName,
                 ps.circle_name as circleName, ps.mandal_name as mandalName, ps.village_name as villageName,
                 ps.phone_no as phoneNo, ps.lat, ps.lng, ps.xmin, ps.ymin, ps.xmax, ps.ymax,
                 ps.source, ps.status, ps.created_by as createdBy, ps.created_at as createdAt,
                 d.name as districtName, d.code as districtCode
          FROM police_stations ps
          LEFT JOIN districts d ON ps.district_id = d.id
          WHERE ps.district_id = ? AND ps.id = ?
          ORDER BY ps.name ASC
        `).all(districtId, stationScopeId)
      : db.prepare(`
          SELECT ps.id, ps.code, ps.name, ps.district_id as districtId,
                 ps.division_name as divisionName, ps.subdivision_name as subdivisionName,
                 ps.circle_name as circleName, ps.mandal_name as mandalName, ps.village_name as villageName,
                 ps.phone_no as phoneNo, ps.lat, ps.lng, ps.xmin, ps.ymin, ps.xmax, ps.ymax,
                 ps.source, ps.status, ps.created_by as createdBy, ps.created_at as createdAt,
                 d.name as districtName, d.code as districtCode
          FROM police_stations ps
          LEFT JOIN districts d ON ps.district_id = d.id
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
    console.error('Error fetching police stations:', error);
    res.status(500).json({ error: 'Failed to load police stations.' });
  }
});

// POST /api/police-stations (District Command creates a new police station or outpost inside its own district)
router.post('/police-stations', authenticateJWT, requireRole('dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  const { name, code, circleName, subdivisionName, divisionName, mandalName, phoneNo, lat, lng } = req.body || {};
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Police station name is required.' });
  }

  try {
    const districtId = resolveDistrictScope(req);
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
        id, code, name, district_id, division_name, subdivision_name, circle_name,
        mandal_name, village_name, phone_no, lat, lng, xmin, ymin, xmax, ymax,
        source, status, created_by, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 'district_created', 'active', ?, ?)
    `).run(
      id,
      cleanCode,
      cleanName,
      districtId,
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
      SELECT id, code, name, district_id as districtId,
             division_name as divisionName, subdivision_name as subdivisionName,
             circle_name as circleName, mandal_name as mandalName, village_name as villageName,
             phone_no as phoneNo, lat, lng, source, status, created_by as createdBy, created_at as createdAt
      FROM police_stations WHERE id = ?
    `).get(id) as any;

    // Auto-create offline Station Commander login for every district-created Police Station
    const shoBadge = `sho_${id.replace(/^ps_/, '')}`;
    const defaultPin = process.env.HERO_DEFAULT_PIN || 'police';
    const shoPinHash = bcrypt.hashSync(defaultPin, 10);
    db.prepare(`
      INSERT OR IGNORE INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, police_station_id, last_heartbeat)
      VALUES (?, ?, ?, ?, 'station_commander', 'Offline', 100, NULL, ?, ?, ?)
    `).run(`u_sho_${id}`, shoBadge, shoPinHash, `${cleanName} PS Commander`, districtId, id, now);

    AuditService.log(req.user?.id || null, `Created police station "${cleanName}" (Login: ${shoBadge}) in district ${districtId}`, req.ip || null, districtId);
    CloudSyncService.enqueue('police_station', id, districtId, created);

    res.status(201).json({
      ...created,
      commanderBadgeNumber: shoBadge,
      commanderPin: defaultPin
    });
  } catch (error) {
    console.error('Error creating police station:', error);
    res.status(500).json({ error: 'Failed to create police station.' });
  }
});

// POST /api/police-stations/:id/commander (Assign / create Station Commander login for offline Police Station Portal)
router.post('/police-stations/:id/commander', authenticateJWT, requireRole('dispatcher', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { badgeNumber, name, pin } = req.body || {};

  try {
    const station = db.prepare('SELECT id, code, name, district_id as districtId FROM police_stations WHERE id = ?').get(id) as
      | { id: string; code: string; name: string; districtId: string }
      | undefined;
    if (!station) return res.status(404).json({ error: 'Police station not found.' });
    if (req.user?.role !== 'state_admin' && station.districtId !== req.user?.districtId) {
      return res.status(403).json({ error: 'Forbidden: Cross-district station assignment denied.' });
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
      INSERT INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, police_station_id, last_heartbeat)
      VALUES (?, ?, ?, ?, 'station_commander', 'Offline', 100, NULL, ?, ?, ?)
    `).run(userId, cleanBadge, pinHash, commanderName, station.districtId, station.id, Date.now());

    AuditService.log(req.user?.id || null, `Created Station Commander ${cleanBadge} for ${station.name}`, req.ip || null, station.districtId);

    res.status(201).json({
      id: userId,
      badgeNumber: cleanBadge,
      pin: effectivePin,
      name: commanderName,
      role: 'station_commander',
      districtId: station.districtId,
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

// GET /api/facilities/district-summary (Real per-district breakdown across all 28 AP districts)
router.get('/facilities/district-summary', authenticateJWT, (_req: AuthenticatedRequest, res: Response) => {
  try {
    const districts = db.prepare(`
      SELECT id, code, name, status, last_sync_at as lastSyncAt
      FROM districts ORDER BY name ASC
    `).all() as Array<{ id: string; code: string; name: string; status: string; lastSyncAt: number | null }>;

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

// GET /api/facilities
router.get('/facilities', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  try {
    const districtId = resolveDistrictScope(req);
    const stationId = resolveStationScope(req);
    const category =
      typeof req.query.category === 'string' && ['police', 'crpf', 'rescue', 'medical'].includes(req.query.category)
        ? req.query.category
        : null;

    const conditions = ['f.district_id = ?'];
    const params: any[] = [districtId];
    if (stationId) {
      conditions.push('f.police_station_id = ?');
      params.push(stationId);
    }
    if (category) {
      conditions.push('f.category = ?');
      params.push(category);
    }

    const items = db.prepare(`
      SELECT f.id, f.district_id as districtId, f.police_station_id as policeStationId,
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
      : db.prepare(`SELECT COUNT(*) as count FROM police_stations WHERE district_id = ? AND status != 'offline'`).get(districtId)) as { count: number };

    const officerRow = (stationId
      ? db.prepare(`
          SELECT COUNT(*) as total,
                 SUM(CASE WHEN status NOT IN ('Offline', 'Lost Connection') THEN 1 ELSE 0 END) as online
          FROM users WHERE district_id = ? AND role = 'officer' AND police_station_id = ?
        `).get(districtId, stationId)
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
    console.error('Error fetching facilities:', error);
    res.status(500).json({ error: 'Failed to load facilities.' });
  }
});

// POST /api/facilities
router.post('/facilities', authenticateJWT, requireRole('dispatcher', 'station_commander', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  const { category, subType, name, status, totalCapacity, availableCount, personnelCount, contactNo, address, lat, lng, notes } = req.body || {};
  if (!['police', 'crpf', 'rescue', 'medical'].includes(category) || !name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Valid category (police | crpf | rescue | medical) and facility name are required.' });
  }

  try {
    const districtId = resolveDistrictScope(req);
    const policeStationId = resolveStationScope(req) || null;
    const id = `fac_${category}_${crypto.randomUUID().slice(0, 8)}`;
    const now = Date.now();
    const safeStatus = ['available', 'partial', 'busy', 'offline'].includes(status) ? status : 'available';
    const cap = Math.max(0, Number(totalCapacity || 0));
    const avail = Math.max(0, Number(availableCount ?? cap));
    const pers = Math.max(0, Number(personnelCount || 0));

    db.prepare(`
      INSERT INTO facilities (
        id, district_id, police_station_id, category, sub_type, name, status,
        total_capacity, available_count, personnel_count, contact_no, address,
        lat, lng, source, notes, updated_by, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'operator', ?, ?, ?)
    `).run(
      id,
      districtId,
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
      SELECT id, district_id as districtId, police_station_id as policeStationId,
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
    console.error('Error creating facility:', error);
    res.status(500).json({ error: 'Failed to create facility.' });
  }
});

// PUT /api/facilities/:id
router.put('/facilities/:id', authenticateJWT, requireRole('dispatcher', 'station_commander', 'state_admin'), (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  try {
    const existing = db.prepare('SELECT id, district_id as districtId, police_station_id as policeStationId FROM facilities WHERE id = ?').get(id) as
      | { id: string; districtId: string; policeStationId: string | null }
      | undefined;
    if (!existing) return res.status(404).json({ error: 'Facility not found.' });
    if (req.user?.role !== 'state_admin' && existing.districtId !== req.user?.districtId) {
      return res.status(403).json({ error: 'Forbidden: Cross-district facility update denied.' });
    }
    if (req.user?.role === 'station_commander' && existing.policeStationId && req.user.policeStationId && existing.policeStationId !== req.user.policeStationId) {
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
router.get('/sync/status', authenticateJWT, requireRole('dispatcher', 'station_commander', 'state_admin'), async (req: AuthenticatedRequest, res: Response) => {
  const districtId = resolveDistrictScope(req);
  await CloudSyncService.checkCloudReachable();
  res.json(CloudSyncService.getStatus(districtId));
});

// POST /api/sync/trigger (District -> State Connectivity is Online Only)
router.post('/sync/trigger', authenticateJWT, requireRole('dispatcher', 'state_admin'), async (req: AuthenticatedRequest, res: Response) => {
  const districtId = resolveDistrictScope(req);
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
});

// POST /api/sync/set-active-district (Switch the District Node laptop's active operational district)
router.post('/sync/set-active-district', authenticateJWT, requireRole('dispatcher', 'state_admin'), async (req: AuthenticatedRequest, res: Response) => {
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

// POST /api/state/users (Assign dispatcher or officer to a district)
router.post('/state/users', authenticateJWT, requireRole('state_admin'), requireOnlineStateLink, (req: AuthenticatedRequest, res: Response) => {
  const { badgeNumber, name, pin, role, districtId, teamId } = req.body;
  if (!badgeNumber || !name || !pin || !districtId || !['officer', 'dispatcher'].includes(role)) {
    return res.status(400).json({ error: 'badgeNumber, name, pin, districtId, and valid role (officer|dispatcher) are required.' });
  }

  try {
    const id = `u_${crypto.randomUUID().slice(0, 8)}`;
    const pinHash = bcrypt.hashSync(String(pin), 10);
    db.prepare(`
      INSERT INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, last_heartbeat)
      VALUES (?, ?, ?, ?, ?, 'Offline', 100, ?, ?, ?)
    `).run(id, badgeNumber.trim(), pinHash, name.trim(), role, teamId || null, districtId, Date.now());

    AuditService.log(req.user?.id || null, `Assigned ${role} ${name} (${badgeNumber}) to district ${districtId}`, req.ip || null, districtId);

    res.status(201).json({
      id,
      badgeNumber: badgeNumber.trim(),
      name: name.trim(),
      role,
      districtId,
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

export default router;
