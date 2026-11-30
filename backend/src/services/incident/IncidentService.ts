import db, { getActiveDistrictId } from '../../config/db';
import { Incident, SosVerificationStatus } from '../../types';
import crypto from 'crypto';
import { AuditService } from '../audit/AuditService';
import { CloudSyncService } from '../sync/CloudSyncService';
import { StationDirectoryService } from '../station/StationDirectoryService';

export interface TimelineEntry {
  timestamp: number;
  event: string;
  lat?: number | null;
  lng?: number | null;
  trigger?: string;
  userPhone?: string;
  sender?: string;
  rawMessage?: string;
  mapsUrl?: string;
  locationDescription?: string;
  capturedAt?: number;
  idempotencyKey?: string;
  reason?: string;
  isStopSignal?: boolean;
  pingCount?: number;
  callAttempts?: number;
  verificationStatus?: SosVerificationStatus;
  escalatedAt?: number | null;
  assignedTeamId?: string | null;
}

export interface SafeWalkSosPingInput {
  alertId: string;
  lat?: number | null;
  lng?: number | null;
  trigger?: string;
  userPhone?: string;
  sender?: string;
  rawMessage?: string;
  mapsUrl?: string;
  locationDescription?: string;
  capturedAt?: number;
  idempotencyKey?: string;
  timestamp?: number;
  status?: 'ping' | 'stop';
  districtId?: string;
}

export interface SafeWalkSosUpsertResult {
  incident: Incident;
  created: boolean;
  isStop: boolean;
  autoEscalated: boolean;
  deduplicated?: boolean;
}

const AUTO_ESCALATE_PING_THRESHOLD = 3;

const INCIDENT_SELECT_COLUMNS = `
  id, title, description, priority, status,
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
`;

function normalizeEpochMs(rawTs?: number): number {
  if (typeof rawTs !== 'number' || !Number.isFinite(rawTs) || rawTs <= 0) {
    return Date.now();
  }
  return rawTs < 1e11 ? Math.round(rawTs * 1000) : Math.round(rawTs);
}

function last10Digits(phone?: string | null): string {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
}

function hasUsableCoords(lat: number | null, lng: number | null): boolean {
  return (
    lat !== null &&
    lng !== null &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    !(Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function parseTimelineSafe(raw: string): TimelineEntry[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as TimelineEntry[]) : [];
  } catch {
    return [];
  }
}

export class IncidentService {
  static findNearestDistrictId(lat: number | null, lng: number | null): string {
    if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      return getActiveDistrictId();
    }

    try {
      const districts = db.prepare(`
        SELECT id, center_lat as centerLat, center_lng as centerLng
        FROM districts
        WHERE center_lat IS NOT NULL AND center_lng IS NOT NULL
      `).all() as Array<{ id: string; centerLat: number; centerLng: number }>;

      if (districts.length === 0) return getActiveDistrictId();

      let bestId = districts[0].id;
      let bestDist = Number.POSITIVE_INFINITY;
      for (const d of districts) {
        const dLat = d.centerLat - lat;
        const dLng = (d.centerLng - lng) * Math.cos((lat * Math.PI) / 180);
        const distSq = dLat * dLat + dLng * dLng;
        if (distSq < bestDist) {
          bestDist = distSq;
          bestId = d.id;
        }
      }
      return bestId;
    } catch {
      return getActiveDistrictId();
    }
  }

  static createIncident(
    title: string,
    description: string,
    priority: 'P1' | 'P2' | 'P3' | 'P4',
    reporterId: string,
    lat: number | null = null,
    lng: number | null = null,
    districtId?: string
  ): Incident {
    const id = crypto.randomUUID();
    const timestamp = Date.now();

    const reporter = db.prepare('SELECT district_id as districtId, police_station_id as policeStationId FROM users WHERE id = ?').get(reporterId) as
      | { districtId: string; policeStationId?: string | null }
      | undefined;
    const matchedStation = StationDirectoryService.matchStationByCoords(lat, lng, districtId || reporter?.districtId);
    const resolvedDistrictId = districtId || matchedStation?.districtId || reporter?.districtId || getActiveDistrictId();
    const resolvedStationId = matchedStation?.stationId || reporter?.policeStationId || null;
    const resolvedStationName =
      matchedStation?.stationName ||
      (resolvedStationId ? StationDirectoryService.getStationById(resolvedStationId)?.name || null : null);

    const initialEvent: TimelineEntry = {
      timestamp,
      lat,
      lng,
      event: `Incident created: "${title}" reported by user ID ${reporterId}`
    };
    const timeline = JSON.stringify([initialEvent]);

    const insert = db.prepare(`
      INSERT INTO incidents (id, title, description, priority, status, location_lat, location_lng, reporter_id, assignee_id, district_id, police_station_id, police_station_name, timestamp, timeline)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insert.run(
      id,
      title,
      description,
      priority,
      'Open',
      lat,
      lng,
      reporterId,
      null,
      resolvedDistrictId,
      resolvedStationId,
      resolvedStationName,
      timestamp,
      timeline
    );
    AuditService.log(reporter ? reporterId : null, `Incident spawned: [${priority}] "${title}" (ID: ${id})`, null, resolvedDistrictId);

    const created: Incident = {
      id,
      title,
      description,
      priority,
      status: 'Open',
      locationLat: lat,
      locationLng: lng,
      reporterId,
      assigneeId: null,
      districtId: resolvedDistrictId,
      policeStationId: resolvedStationId,
      policeStationName: resolvedStationName,
      timestamp,
      timeline
    };

    if (resolvedStationId && resolvedStationName) {
      this.emitAutoDispatchBriefing(created, resolvedDistrictId, resolvedStationId, resolvedStationName, reporterId);
    }

    CloudSyncService.enqueue('incident', id, resolvedDistrictId, created);
    return created;
  }

  /**
   * Idempotent upsert by alertId (or open per-phone SOS session for SMS/notification alerts).
   * Preserves raw SOS content, Google Maps URL, capture timestamps, and chronological path breadcrumbs.
   */
  static upsertSafeWalkSosPing(input: SafeWalkSosPingInput): SafeWalkSosUpsertResult {
    let alertId = input.alertId.trim();
    const rawLat = typeof input.lat === 'number' && Number.isFinite(input.lat) ? input.lat : null;
    const rawLng = typeof input.lng === 'number' && Number.isFinite(input.lng) ? input.lng : null;
    const validCoords = hasUsableCoords(rawLat, rawLng);
    const lat = validCoords ? rawLat : null;
    const lng = validCoords ? rawLng : null;
    const trigger = (input.trigger || 'manual').trim() || 'manual';
    const userPhone = (input.userPhone || 'anonymous').trim() || 'anonymous';
    const sender = typeof input.sender === 'string' && input.sender.trim() ? input.sender.trim() : userPhone;
    const rawMessage = typeof input.rawMessage === 'string' && input.rawMessage.trim() ? input.rawMessage.trim() : undefined;
    const mapsUrl = typeof input.mapsUrl === 'string' && input.mapsUrl.trim() ? input.mapsUrl.trim() : undefined;
    const locationDescription =
      typeof input.locationDescription === 'string' && input.locationDescription.trim()
        ? input.locationDescription.trim()
        : undefined;
    const idempotencyKey =
      typeof input.idempotencyKey === 'string' && input.idempotencyKey.trim()
        ? input.idempotencyKey.trim()
        : undefined;
    const timestampMs = normalizeEpochMs(input.timestamp);
    const capturedAtMs = input.capturedAt != null ? normalizeEpochMs(input.capturedAt) : timestampMs;
    const isStop = input.status === 'stop';

    let existing = this.getIncidentById(alertId);

    // Group sequential non-UUID SMS/notification alerts from the same phone into one active SOS session box
    const phoneTail = last10Digits(userPhone);
    if (!existing && phoneTail.length >= 7 && (alertId.startsWith('notif-') || alertId.startsWith('sms-') || alertId.startsWith('phone-'))) {
      const openCandidates = db.prepare(`
        SELECT ${INCIDENT_SELECT_COLUMNS}
        FROM incidents
        WHERE priority = 'P1' AND status IN ('Open', 'Dispatched')
        ORDER BY timestamp DESC
        LIMIT 80
      `).all() as Incident[];
      const activeForPhone = openCandidates.find(
        cand => cand.verificationStatus !== 'safe' && last10Digits(cand.reporterId) === phoneTail
      );
      if (activeForPhone) {
        existing = activeForPhone;
        alertId = activeForPhone.id;
      }
    }

    if (!existing) {
      const matchedStation = StationDirectoryService.matchStationByCoords(lat, lng, input.districtId);
      const resolvedDistrictId = input.districtId || matchedStation?.districtId || this.findNearestDistrictId(lat, lng);
      const resolvedStationId = matchedStation?.stationId || null;
      const resolvedStationName = matchedStation?.stationName || null;
      const initialVerificationStatus: SosVerificationStatus = isStop ? 'safe' : 'pending_call';
      const initialEntry: TimelineEntry = {
        timestamp: timestampMs,
        lat,
        lng,
        trigger,
        userPhone,
        ...(sender !== userPhone ? { sender } : {}),
        ...(rawMessage ? { rawMessage } : {}),
        ...(mapsUrl ? { mapsUrl } : {}),
        ...(locationDescription ? { locationDescription } : {}),
        ...(capturedAtMs !== timestampMs ? { capturedAt: capturedAtMs } : {}),
        ...(idempotencyKey ? { idempotencyKey } : {}),
        pingCount: 1,
        verificationStatus: initialVerificationStatus,
        ...(isStop ? { isStopSignal: true } : {}),
        event: isStop
          ? 'Citizen Stop SOS (HERO-STOP): Reporter marked Safe (Call to verify)'
          : `SafeWalk SOS Triggered (${trigger})`
      };

      const title = `SafeWalk SOS (${trigger.toUpperCase()}): ${userPhone}`;
      const description = rawMessage
        ? rawMessage
        : isStop
          ? `SafeWalk citizen SOS [${alertId}] from ${userPhone} reported STOP signal at ${new Date(timestampMs).toISOString()}. Call reporter to verify before closing.`
          : `Citizen emergency SOS [${alertId}] from ${userPhone} (${trigger}). Call reporter first; live GPS tracking active.`;

      const timelineJson = JSON.stringify([initialEntry]);

      db.prepare(`
        INSERT INTO incidents (
          id, title, description, priority, status, location_lat, location_lng,
          reporter_id, assignee_id, district_id, police_station_id, police_station_name, timestamp, timeline,
          ping_count, call_attempts, verification_status, escalated_at, assigned_team_id
        )
        VALUES (?, ?, ?, 'P1', 'Open', ?, ?, ?, NULL, ?, ?, ?, ?, ?, 1, 0, ?, NULL, NULL)
      `).run(
        alertId,
        title,
        description,
        lat,
        lng,
        userPhone,
        resolvedDistrictId,
        resolvedStationId,
        resolvedStationName,
        timestampMs,
        timelineJson,
        initialVerificationStatus
      );

      AuditService.log(
        null,
        `SafeWalk P1 SOS opened: alertId=${alertId} caller=${userPhone} trigger=${trigger}`,
        null,
        resolvedDistrictId
      );

      const created = this.getIncidentById(alertId)!;
      if (resolvedStationId && resolvedStationName) {
        this.emitAutoDispatchBriefing(
          created,
          resolvedDistrictId,
          resolvedStationId,
          resolvedStationName,
          null,
          'GPS coordinates auto-matched and pushed directly to District HQ & Police Station.'
        );
      }
      CloudSyncService.enqueue('incident', alertId, resolvedDistrictId, created);
      void CloudSyncService.pushSingleIncidentDirect(created);

      return { incident: created, created: true, isStop, autoEscalated: false, deduplicated: false };
    }

    // Existing incident: check strict idempotency before mutating timeline/counters
    const timeline = parseTimelineSafe(existing.timeline);
    const eventLabel = isStop
      ? 'Citizen Stop SOS (HERO-STOP): Reporter marked Safe (Call to verify)'
      : 'Location Ping';

    const isDuplicateReplay = timeline.some(
      entry =>
        (idempotencyKey && entry.idempotencyKey && entry.idempotencyKey === idempotencyKey) ||
        (entry.timestamp === timestampMs &&
          entry.event === eventLabel &&
          (entry.lat ?? null) === lat &&
          (entry.lng ?? null) === lng &&
          (entry.rawMessage ?? undefined) === rawMessage)
    );

    if (isDuplicateReplay) {
      return { incident: existing, created: false, isStop, autoEscalated: false, deduplicated: true };
    }

    const nextLat = lat ?? existing.locationLat;
    const nextLng = lng ?? existing.locationLng;
    const nextReporter =
      existing.reporterId === 'anonymous' && userPhone !== 'anonymous' ? userPhone : existing.reporterId;

    let nextPingCount = existing.pingCount ?? 1;
    let nextVerificationStatus: SosVerificationStatus = existing.verificationStatus || 'pending_call';
    let nextEscalatedAt: number | null = existing.escalatedAt ?? null;
    const rematchedStation =
      (!existing.policeStationId || input.districtId) && hasUsableCoords(nextLat, nextLng)
        ? StationDirectoryService.matchStationByCoords(nextLat, nextLng, input.districtId || existing.districtId)
        : null;
    let nextDistrictId =
      input.districtId || existing.districtId || rematchedStation?.districtId || this.findNearestDistrictId(nextLat, nextLng);
    const nextStationId = existing.policeStationId || rematchedStation?.stationId || null;
    const nextStationName = existing.policeStationName || rematchedStation?.stationName || null;
    let autoEscalated = false;

    if (!isStop) {
      nextPingCount += 1;
    } else if (existing.status === 'Open') {
      nextVerificationStatus = 'safe';
    }

    const canAutoEscalate =
      !isStop &&
      existing.status === 'Open' &&
      (nextVerificationStatus === 'pending_call' || nextVerificationStatus === 'calling') &&
      nextPingCount >= AUTO_ESCALATE_PING_THRESHOLD;

    if (canAutoEscalate) {
      autoEscalated = true;
      nextVerificationStatus = 'escalated_state';
      nextEscalatedAt = Date.now();
      nextDistrictId =
        input.districtId || existing.districtId || rematchedStation?.districtId || this.findNearestDistrictId(nextLat, nextLng);
    }

    timeline.push({
      lat,
      lng,
      timestamp: timestampMs,
      trigger,
      userPhone: userPhone !== 'anonymous' ? userPhone : existing.reporterId,
      ...(sender !== userPhone ? { sender } : {}),
      ...(rawMessage ? { rawMessage } : {}),
      ...(mapsUrl ? { mapsUrl } : {}),
      ...(locationDescription ? { locationDescription } : {}),
      ...(capturedAtMs !== timestampMs ? { capturedAt: capturedAtMs } : {}),
      ...(idempotencyKey ? { idempotencyKey } : {}),
      event: eventLabel,
      pingCount: nextPingCount,
      verificationStatus: nextVerificationStatus,
      ...(autoEscalated ? { escalatedAt: nextEscalatedAt } : {}),
      ...(isStop ? { isStopSignal: true } : {})
    });

    if (autoEscalated) {
      timeline.push({
        lat: nextLat,
        lng: nextLng,
        timestamp: nextEscalatedAt || Date.now(),
        event: `Auto-escalated directly to Main Command → State Admin (${nextPingCount} unstopped pings) & auto-pushed to District ${nextDistrictId}${nextStationName ? ` + ${nextStationName} PS` : ''}`,
        pingCount: nextPingCount,
        verificationStatus: 'escalated_state',
        escalatedAt: nextEscalatedAt
      });
      AuditService.log(
        null,
        `SafeWalk SOS auto-escalated after ${nextPingCount} unstopped pings: alertId=${alertId} district=${nextDistrictId} station=${nextStationId || 'none'}`,
        null,
        nextDistrictId
      );
    }

    // Keep timeline strictly sorted in chronological order so A -> B -> C path connects accurately
    timeline.sort((a, b) => a.timestamp - b.timestamp);

    const nextDescription = rawMessage ? rawMessage : existing.description;
    const nextTimelineJson = JSON.stringify(timeline);

    db.prepare(`
      UPDATE incidents
      SET description = ?, location_lat = ?, location_lng = ?, reporter_id = ?, district_id = ?,
          police_station_id = ?, police_station_name = ?,
          timeline = ?, ping_count = ?, verification_status = ?, escalated_at = ?
      WHERE id = ?
    `).run(
      nextDescription,
      nextLat,
      nextLng,
      nextReporter,
      nextDistrictId,
      nextStationId,
      nextStationName,
      nextTimelineJson,
      nextPingCount,
      nextVerificationStatus,
      nextEscalatedAt,
      alertId
    );

    const updated = this.getIncidentById(alertId)!;
    if (nextStationId && nextStationName && (!existing.policeStationId || autoEscalated)) {
      this.emitAutoDispatchBriefing(
        updated,
        nextDistrictId,
        nextStationId,
        nextStationName,
        null,
        autoEscalated ? 'Auto-escalated SOS pushed directly to District HQ & Police Station.' : 'Coordinates matched and pushed directly to District HQ & Police Station.'
      );
    }
    CloudSyncService.enqueue('incident', alertId, updated.districtId || getActiveDistrictId(), updated);
    void CloudSyncService.pushSingleIncidentDirect(updated);

    return { incident: updated, created: false, isStop, autoEscalated, deduplicated: false };
  }

  static triggerSOS(officerId: string, lat: number | null, lng: number | null, districtId?: string): Incident {
    const officer = db.prepare('SELECT name, district_id as districtId FROM users WHERE id = ?').get(officerId) as
      | { name: string; districtId: string }
      | undefined;
    const officerName = officer?.name || `Officer (${officerId})`;
    const resolvedDistrictId = districtId || officer?.districtId || getActiveDistrictId();

    db.prepare("UPDATE users SET status = 'Emergency' WHERE id = ?").run(officerId);

    const incident = this.createIncident(
      `CRITICAL SOS: Emergency alert from ${officerName}`,
      `SOS signal manually initiated by ${officerName}. Priority P1 Emergency channels active.`,
      'P1',
      officerId,
      lat,
      lng,
      resolvedDistrictId
    );

    this.addTimelineEvent(
      incident.id,
      `SOS beacon triggered by ${officerName} at coordinates [${lat ?? 0}, ${lng ?? 0}]`,
      { lat, lng }
    );

    return this.getIncidentById(incident.id) || incident;
  }

  static getIncidentById(incidentId: string): Incident | null {
    const row = db.prepare(`
      SELECT ${INCIDENT_SELECT_COLUMNS}
      FROM incidents WHERE id = ?
    `).get(incidentId) as Incident | undefined;
    return row || null;
  }

  static assignOfficer(incidentId: string, assigneeId: string, assignerId: string, teamId?: string | null): Incident | null {
    const incident = db.prepare('SELECT id, district_id as districtId FROM incidents WHERE id = ?').get(incidentId) as
      | { id: string; districtId: string }
      | undefined;
    const officer = db.prepare('SELECT name, district_id as districtId, team_id as teamId FROM users WHERE id = ?').get(assigneeId) as
      | { name: string; districtId: string; teamId: string | null }
      | undefined;

    if (!incident || !officer) return null;

    const resolvedTeamId = teamId !== undefined ? teamId : officer.teamId;

    db.prepare("UPDATE users SET status = 'Assigned' WHERE id = ?").run(assigneeId);
    db.prepare(`
      UPDATE incidents
      SET assignee_id = ?, status = 'Dispatched', verification_status = 'dispatched_rescue', assigned_team_id = ?
      WHERE id = ?
    `).run(assigneeId, resolvedTeamId || null, incidentId);

    this.addTimelineEvent(
      incidentId,
      `Rescue/Police Officer ${officer.name} dispatched by Command (ID: ${assignerId})`,
      { verificationStatus: 'dispatched_rescue', assignedTeamId: resolvedTeamId || null }
    );
    AuditService.log(assignerId, `Dispatched ${officer.name} to incident ${incidentId}`, null, incident.districtId);

    const updated = this.getIncidentById(incidentId);
    if (updated) {
      CloudSyncService.enqueue('incident', incidentId, incident.districtId, updated);
      void CloudSyncService.pushSingleIncidentDirect(updated);
    }
    return updated;
  }

  static recordVerificationAction(
    incidentId: string,
    action: 'calling' | 'safe' | 'no_response' | 'escalate',
    actorId: string,
    options?: { districtId?: string; notes?: string }
  ): Incident | null {
    const existing = this.getIncidentById(incidentId);
    if (!existing) return null;

    const nextCalls =
      action === 'calling' || action === 'no_response'
        ? (existing.callAttempts ?? 0) + 1
        : existing.callAttempts ?? 0;

    if (action === 'safe') {
      db.prepare(`
        UPDATE incidents
        SET status = 'Closed', verification_status = 'safe', call_attempts = ?
        WHERE id = ?
      `).run(nextCalls, incidentId);
      this.addTimelineEvent(incidentId, `Reporter confirmed Safe on Receiver Call Queue (${options?.notes || 'Verified safe'})`, {
        reason: 'false_alarm',
        callAttempts: nextCalls,
        verificationStatus: 'safe'
      });
      const validActor = db.prepare('SELECT id FROM users WHERE id = ?').get(actorId) ? actorId : null;
      AuditService.log(validActor, `SOS ${incidentId} closed as safe (${actorId}) from Receiver Call Queue`, null, existing.districtId);
    } else if (action === 'calling') {
      db.prepare(`
        UPDATE incidents
        SET verification_status = 'calling', call_attempts = ?
        WHERE id = ?
      `).run(nextCalls, incidentId);
      this.addTimelineEvent(incidentId, `Receiver initiated verification call #${nextCalls} to ${existing.reporterId}`, {
        callAttempts: nextCalls,
        verificationStatus: 'calling'
      });
    } else {
      const escalatedAt = existing.escalatedAt || Date.now();
      const targetDistrict =
        options?.districtId?.trim() ||
        existing.districtId ||
        this.findNearestDistrictId(existing.locationLat, existing.locationLng);
      const matchedStation =
        existing.policeStationId
          ? { stationId: existing.policeStationId, stationName: existing.policeStationName || existing.policeStationId, districtId: targetDistrict }
          : StationDirectoryService.matchStationByCoords(existing.locationLat, existing.locationLng, targetDistrict);
      const resolvedStationId = matchedStation?.stationId || null;
      const resolvedStationName = matchedStation?.stationName || null;

      db.prepare(`
        UPDATE incidents
        SET verification_status = 'escalated_state',
            call_attempts = ?,
            escalated_at = ?,
            district_id = ?,
            police_station_id = COALESCE(police_station_id, ?),
            police_station_name = COALESCE(police_station_name, ?)
        WHERE id = ?
      `).run(nextCalls, escalatedAt, targetDistrict, resolvedStationId, resolvedStationName, incidentId);

      const label =
        action === 'no_response'
          ? `No response on verification call #${nextCalls} — auto-pushed to State Admin, District ${targetDistrict}${resolvedStationName ? ` & ${resolvedStationName} PS` : ''}`
          : `Escalated directly from Receiver — auto-pushed to State Admin, District ${targetDistrict}${resolvedStationName ? ` & ${resolvedStationName} PS` : ''}`;

      this.addTimelineEvent(incidentId, label, {
        callAttempts: nextCalls,
        verificationStatus: 'escalated_state',
        escalatedAt
      });
      const validActor = db.prepare('SELECT id FROM users WHERE id = ?').get(actorId) ? actorId : null;
      AuditService.log(validActor, `SOS ${incidentId} escalated (${action}, ${actorId}) to State Admin / District ${targetDistrict} / PS ${resolvedStationId || 'none'}`, null, targetDistrict);
    }

    const updated = this.getIncidentById(incidentId);
    if (updated) {
      if ((action === 'no_response' || action === 'escalate') && updated.policeStationId && updated.policeStationName) {
        this.emitAutoDispatchBriefing(
          updated,
          updated.districtId,
          updated.policeStationId,
          updated.policeStationName,
          actorId,
          'Escalated SOS pushed directly to District Command & Police Station.'
        );
      }
      CloudSyncService.enqueue('incident', incidentId, updated.districtId || getActiveDistrictId(), updated);
      void CloudSyncService.pushSingleIncidentDirect(updated);
    }
    return updated;
  }

  static routeIncidentToDistrict(incidentId: string, districtId: string, adminId: string): Incident | null {
    const existing = this.getIncidentById(incidentId);
    if (!existing) return null;

    const matchedStation = StationDirectoryService.matchStationByCoords(
      existing.locationLat,
      existing.locationLng,
      districtId
    );
    const resolvedStationId = matchedStation?.stationId || null;
    const resolvedStationName = matchedStation?.stationName || null;

    db.prepare(`
      UPDATE incidents
      SET district_id = ?,
          police_station_id = COALESCE(?, police_station_id),
          police_station_name = COALESCE(?, police_station_name),
          verification_status = 'assigned_district'
      WHERE id = ?
    `).run(districtId, resolvedStationId, resolvedStationName, incidentId);

    this.addTimelineEvent(
      incidentId,
      `State Admin routed SOS alert directly to District Command (${districtId})${resolvedStationName ? ` & ${resolvedStationName} PS` : ''}`,
      { verificationStatus: 'assigned_district' }
    );
    AuditService.log(adminId, `Routed incident ${incidentId} to District ${districtId} (PS: ${resolvedStationId || 'none'})`, null, districtId);

    const updated = this.getIncidentById(incidentId);
    if (updated) {
      if (updated.policeStationId && updated.policeStationName) {
        this.emitAutoDispatchBriefing(
          updated,
          districtId,
          updated.policeStationId,
          updated.policeStationName,
          adminId,
          'State Admin routed alert simultaneously to District Command & Police Station.'
        );
      }
      CloudSyncService.enqueue('incident', incidentId, districtId, updated);
      void CloudSyncService.pushSingleIncidentDirect(updated);
    }
    return updated;
  }

  static transferToPoliceStation(
    incidentId: string,
    targetStationId: string,
    actorId: string,
    note?: string
  ): { incident: Incident; station: { id: string; name: string; districtId: string }; transferMessage: any } | null {
    const existing = this.getIncidentById(incidentId);
    const station = db.prepare(`
      SELECT id, name, district_id as districtId FROM police_stations WHERE id = ?
    `).get(targetStationId) as { id: string; name: string; districtId: string } | undefined;

    if (!existing || !station) return null;

    db.prepare(`
      UPDATE incidents
      SET district_id = ?, police_station_id = ?, police_station_name = ?,
          verification_status = CASE WHEN verification_status IN ('pending_call', 'calling', 'escalated_state') THEN 'assigned_district' ELSE verification_status END
      WHERE id = ?
    `).run(station.districtId, station.id, station.name, incidentId);

    const noteSuffix = note && note.trim() ? ` — Directive: "${note.trim()}"` : '';
    this.addTimelineEvent(
      incidentId,
      `Incident & SOS communication transferred to ${station.name} Police Station (${station.id})${noteSuffix}`,
      { verificationStatus: 'assigned_district' }
    );

    const msgId = crypto.randomUUID();
    const ts = Date.now();
    const validSender = db.prepare('SELECT id FROM users WHERE id = ?').get(actorId)
      ? actorId
      : (db.prepare("SELECT id FROM users WHERE role IN ('state_admin','dispatcher') LIMIT 1").get() as { id: string } | undefined)?.id || 'u_disp1';
    const msgBody = `[TRANSFER TO ${station.name.toUpperCase()} PS] Case ${existing.title} (${existing.priority}, Caller: ${existing.reporterId})${note && note.trim() ? `: ${note.trim()}` : ' — Take operational command and respond.'}`;

    db.prepare(`
      INSERT INTO messages (id, sender_id, recipient_id, team_id, district_id, police_station_id, body, priority, timestamp, is_broadcast)
      VALUES (?, ?, NULL, NULL, ?, ?, ?, 1, ?, 0)
    `).run(msgId, validSender, station.districtId, station.id, msgBody, ts);

    const transferMessage = {
      id: msgId,
      senderId: validSender,
      recipientId: null,
      teamId: null,
      districtId: station.districtId,
      policeStationId: station.id,
      policeStationName: station.name,
      body: msgBody,
      priority: 1,
      timestamp: ts,
      isBroadcast: false
    };

    AuditService.log(actorId, `Transferred incident ${incidentId} & comms to ${station.name} PS (${station.id})`, null, station.districtId);

    const updated = this.getIncidentById(incidentId)!;
    CloudSyncService.enqueue('incident', incidentId, station.districtId, updated);
    CloudSyncService.enqueue('message', msgId, station.districtId, transferMessage);
    void CloudSyncService.pushSingleIncidentDirect(updated);

    return { incident: updated, station, transferMessage };
  }

  static updateOfficerRescueProgress(
    incidentId: string,
    officerId: string,
    stage: 'accepted' | 'en_route' | 'reached' | 'rescued',
    notes?: string
  ): Incident | null {
    const existing = this.getIncidentById(incidentId);
    if (!existing) return null;

    const stageLabels: Record<typeof stage, string> = {
      accepted: 'Rescue team accepted SOS assignment',
      en_route: 'Rescue team en route to victim coordinates',
      reached: 'Rescue team reached victim coordinates',
      rescued: 'Victim assisted & rescued safely'
    };

    if (stage === 'rescued') {
      db.prepare(`
        UPDATE incidents
        SET status = 'Resolved', verification_status = 'resolved'
        WHERE id = ?
      `).run(incidentId);
      db.prepare("UPDATE users SET status = 'Available' WHERE id = ?").run(officerId);
    } else {
      db.prepare(`
        UPDATE incidents
        SET status = 'Dispatched', verification_status = 'dispatched_rescue'
        WHERE id = ?
      `).run(incidentId);
      db.prepare("UPDATE users SET status = 'Busy' WHERE id = ?").run(officerId);
    }

    const detail = notes && notes.trim() ? ` — ${notes.trim()}` : '';
    this.addTimelineEvent(incidentId, `${stageLabels[stage]}${detail} (Officer ${officerId})`, {
      verificationStatus: stage === 'rescued' ? 'resolved' : 'dispatched_rescue',
      ...(stage === 'rescued' ? { reason: 'assisted' } : {})
    });
    AuditService.log(officerId, `Rescue stage [${stage}] for SOS ${incidentId}`, null, existing.districtId);

    const updated = this.getIncidentById(incidentId);
    if (updated) {
      CloudSyncService.enqueue('incident', incidentId, existing.districtId, updated);
      void CloudSyncService.pushSingleIncidentDirect(updated);
    }
    return updated;
  }

  static updateStatus(
    incidentId: string,
    status: 'Open' | 'Dispatched' | 'Resolved' | 'Closed',
    userId: string,
    reason?: string
  ): Incident | null {
    const existing = db.prepare('SELECT id, district_id as districtId FROM incidents WHERE id = ?').get(incidentId) as
      | { id: string; districtId: string }
      | undefined;
    if (!existing) return null;

    const nextVerificationStatus: SosVerificationStatus | null =
      reason === 'false_alarm'
        ? 'safe'
        : status === 'Resolved' || status === 'Closed'
          ? 'resolved'
          : status === 'Dispatched'
            ? 'dispatched_rescue'
            : null;

    if (nextVerificationStatus) {
      db.prepare('UPDATE incidents SET status = ?, verification_status = ? WHERE id = ?').run(
        status,
        nextVerificationStatus,
        incidentId
      );
    } else {
      db.prepare('UPDATE incidents SET status = ? WHERE id = ?').run(status, incidentId);
    }

    const reasonSuffix = reason && reason.trim() ? ` (${reason.trim()})` : '';
    this.addTimelineEvent(
      incidentId,
      `Incident status changed to: ${status}${reasonSuffix} by user ID ${userId}`,
      {
        ...(reason && reason.trim() ? { reason: reason.trim() } : {}),
        ...(nextVerificationStatus ? { verificationStatus: nextVerificationStatus } : {})
      }
    );
    AuditService.log(userId, `Updated Incident ${incidentId} status to ${status}${reasonSuffix}`, null, existing.districtId);

    const updated = this.getIncidentById(incidentId);
    if (updated) {
      CloudSyncService.enqueue('incident', incidentId, existing.districtId, updated);
      void CloudSyncService.pushSingleIncidentDirect(updated);
    }
    return updated;
  }

  static addTimelineEvent(
    incidentId: string,
    eventText: string,
    extras?: Partial<TimelineEntry>
  ): void {
    try {
      const result = db.prepare('SELECT timeline FROM incidents WHERE id = ?').get(incidentId) as { timeline: string } | undefined;
      if (!result) return;

      const timeline = parseTimelineSafe(result.timeline);
      timeline.push({
        timestamp: Date.now(),
        event: eventText,
        ...(extras || {})
      });

      db.prepare('UPDATE incidents SET timeline = ? WHERE id = ?').run(JSON.stringify(timeline), incidentId);
    } catch (error) {
      console.error('Failed to append event to incident timeline:', error);
    }
  }

  /**
   * Emits an automatic tactical briefing message into Police Station & District comms
   * (deduplicated per incident+station) so both portals see the SOS dispatch immediately.
   */
  static emitAutoDispatchBriefing(
    incident: Incident,
    districtId: string,
    stationId: string,
    stationName: string,
    actorId?: string | null,
    note?: string
  ): void {
    try {
      const marker = `[AUTO-PUSH:${incident.id}:${stationId}]`;
      const existingMsg = db.prepare(
        'SELECT id FROM messages WHERE police_station_id = ? AND body LIKE ? LIMIT 1'
      ).get(stationId, `%${marker}%`) as { id: string } | undefined;
      if (existingMsg) return;

      const validSender =
        (actorId && db.prepare('SELECT id FROM users WHERE id = ?').get(actorId) ? actorId : null) ||
        (db.prepare("SELECT id FROM users WHERE role IN ('state_admin','dispatcher') LIMIT 1").get() as { id: string } | undefined)?.id;
      if (!validSender) return;

      const coordsText =
        incident.locationLat != null && incident.locationLng != null
          ? `GPS ${incident.locationLat.toFixed(5)}, ${incident.locationLng.toFixed(5)}`
          : 'GPS Pending';
      const body = `[AUTO-PUSH TO ${stationName.toUpperCase()} PS] ${incident.title} (${coordsText}) — ${note || 'Auto-matched by coordinates; assign patrol officer & start navigation.'} ${marker}`;
      const msgId = crypto.randomUUID();
      const ts = Date.now();
      db.prepare(`
        INSERT INTO messages (id, sender_id, recipient_id, team_id, district_id, police_station_id, body, priority, timestamp, is_broadcast)
        VALUES (?, ?, NULL, NULL, ?, ?, ?, 1, ?, 0)
      `).run(msgId, validSender, districtId, stationId, body, ts);
    } catch (err) {
      console.warn('[IncidentService] Failed to record auto-dispatch briefing:', err);
    }
  }

  static getActiveIncidents(districtId?: string, policeStationId?: string): Incident[] {
    try {
      if (districtId && policeStationId) {
        return db.prepare(`
          SELECT ${INCIDENT_SELECT_COLUMNS}
          FROM incidents
          WHERE status != 'Closed' AND district_id = ? AND police_station_id = ?
          ORDER BY priority ASC, timestamp DESC
        `).all(districtId, policeStationId) as Incident[];
      }
      if (policeStationId) {
        return db.prepare(`
          SELECT ${INCIDENT_SELECT_COLUMNS}
          FROM incidents
          WHERE status != 'Closed' AND police_station_id = ?
          ORDER BY priority ASC, timestamp DESC
        `).all(policeStationId) as Incident[];
      }
      if (districtId) {
        return db.prepare(`
          SELECT ${INCIDENT_SELECT_COLUMNS}
          FROM incidents
          WHERE status != 'Closed' AND district_id = ?
          ORDER BY priority ASC, timestamp DESC
        `).all(districtId) as Incident[];
      }
      return db.prepare(`
        SELECT ${INCIDENT_SELECT_COLUMNS}
        FROM incidents
        WHERE status != 'Closed'
        ORDER BY priority ASC, timestamp DESC
      `).all() as Incident[];
    } catch (error) {
      console.error('Failed to fetch active incidents:', error);
      return [];
    }
  }
}
