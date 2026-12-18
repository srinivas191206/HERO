import db, { getActiveDistrictId } from '../../config/db';
import {
  DeliveryStatus,
  EventSourceType,
  Incident,
  IncidentConfidence,
  IncidentLifecycleState,
  IncidentTimelineRecord,
  IncidentUrgency,
  IncidentVerificationAction,
  IncidentVerificationRecord,
  SosVerificationStatus,
  UserRole
} from '../../types';
import crypto from 'crypto';
import { AuditService } from '../audit/AuditService';
import { CloudSyncService } from '../sync/CloudSyncService';
import { StationDirectoryService } from '../station/StationDirectoryService';

export const INCIDENT_LIFECYCLE_TRANSITIONS: Record<IncidentLifecycleState, IncidentLifecycleState[]> = {
  received: [
    'unverified',
    'pending_verification',
    'confirmed',
    'triaged',
    'assigned_to_city',
    'assigned_to_station',
    'dispatched',
    'unable_to_verify',
    'accidental_cancelled',
    'resolved',
    'closed'
  ],
  unverified: [
    'pending_verification',
    'confirmed',
    'triaged',
    'assigned_to_city',
    'assigned_to_station',
    'dispatched',
    'unable_to_verify',
    'accidental_cancelled',
    'closed'
  ],
  pending_verification: [
    'confirmed',
    'triaged',
    'assigned_to_city',
    'assigned_to_station',
    'dispatched',
    'unable_to_verify',
    'accidental_cancelled',
    'resolved',
    'closed'
  ],
  confirmed: [
    'triaged',
    'assigned_to_city',
    'assigned_to_station',
    'dispatched',
    'on_scene',
    'resolved',
    'closed',
    'accidental_cancelled'
  ],
  triaged: [
    'confirmed',
    'assigned_to_city',
    'assigned_to_station',
    'dispatched',
    'on_scene',
    'resolved',
    'closed',
    'unable_to_verify',
    'accidental_cancelled'
  ],
  assigned_to_city: [
    'confirmed',
    'triaged',
    'assigned_to_station',
    'dispatched',
    'on_scene',
    'resolved',
    'closed',
    'unable_to_verify',
    'accidental_cancelled'
  ],
  assigned_to_station: [
    'confirmed',
    'triaged',
    'assigned_to_city',
    'dispatched',
    'on_scene',
    'resolved',
    'closed',
    'unable_to_verify',
    'accidental_cancelled'
  ],
  dispatched: ['on_scene', 'assigned_to_station', 'resolved', 'closed', 'unable_to_verify', 'accidental_cancelled'],
  on_scene: ['dispatched', 'resolved', 'closed', 'unable_to_verify'],
  resolved: ['closed', 'dispatched', 'on_scene'],
  closed: [],
  unable_to_verify: ['pending_verification', 'confirmed', 'triaged', 'closed'],
  accidental_cancelled: ['closed', 'pending_verification']
};

export class IncidentLifecycleError extends Error {
  readonly code: number;
  constructor(message: string, code = 400) {
    super(message);
    this.name = 'IncidentLifecycleError';
    this.code = code;
  }
}

export function mapPriorityToUrgency(priority: Incident['priority']): IncidentUrgency {
  switch (priority) {
    case 'P1':
      return 'critical';
    case 'P2':
      return 'high';
    case 'P4':
      return 'low';
    default:
      return 'medium';
  }
}

export function mapUrgencyToPriority(urgency: IncidentUrgency): Incident['priority'] {
  switch (urgency) {
    case 'critical':
      return 'P1';
    case 'high':
      return 'P2';
    case 'low':
      return 'P4';
    default:
      return 'P3';
  }
}

export function mapLifecycleToLegacyStatus(lifecycle: IncidentLifecycleState): Incident['status'] {
  switch (lifecycle) {
    case 'dispatched':
    case 'on_scene':
      return 'Dispatched';
    case 'resolved':
      return 'Resolved';
    case 'closed':
    case 'unable_to_verify':
    case 'accidental_cancelled':
      return 'Closed';
    default:
      return 'Open';
  }
}

function generateReferenceNumber(id: string): string {
  const clean = id.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 10);
  return `INC-${clean || crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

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
  sourceType?: EventSourceType;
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
  locationAccuracy?: number | null;
  locationStatus?: string;
  capturedAt?: number;
  idempotencyKey?: string;
  timestamp?: number;
  status?: 'ping' | 'stop';
  districtId?: string;
  sourceApp?: string;
  transport?: string;
  citizenDeviceId?: string;
  receiverDeviceId?: string;
}

export type SosRoutingStatus =
  | 'resolved'
  | 'campus_demo_routed'
  | 'unresolved_missing_location'
  | 'unresolved_unmapped_station'
  | 'review_required';

export interface SafeWalkSosUpsertResult {
  incident: Incident;
  eventId?: string;
  created: boolean;
  isStop: boolean;
  autoEscalated: boolean;
  deduplicated?: boolean;
  conflict?: boolean;
  conflictReason?: string;
  routingStatus?: SosRoutingStatus;
  receivedAt?: number;
}

const AUTO_ESCALATE_PING_THRESHOLD = 3;

const INCIDENT_SELECT_COLUMNS = `
  id,
  COALESCE(reference_number, 'INC-' || UPPER(SUBSTR(REPLACE(id, '-', ''), 1, 10))) as referenceNumber,
  title, description, category,
  incident_type as incidentType,
  COALESCE(people_affected, 0) as peopleAffected,
  photo_data as photoData,
  idempotency_key as idempotencyKey,
  COALESCE(source_classification, 'system') as sourceClassification,
  priority, status,
  COALESCE(lifecycle_state, 'received') as lifecycleState,
  COALESCE(urgency, CASE priority WHEN 'P1' THEN 'critical' WHEN 'P2' THEN 'high' WHEN 'P3' THEN 'medium' ELSE 'low' END) as urgency,
  COALESCE(confidence, 'unknown') as confidence,
  COALESCE(delivery_status, 'backend_received') as deliveryStatus,
  operator_acknowledged_at as operatorAcknowledgedAt,
  operator_acknowledged_by as operatorAcknowledgedBy,
  location_lat as locationLat, location_lng as locationLng,
  location_accuracy as locationAccuracy,
  location_timestamp as locationTimestamp,
  reporter_id as reporterId, assignee_id as assigneeId,
  district_id as districtId,
  city_id as cityId,
  city_name as cityName,
  police_station_id as policeStationId,
  police_station_name as policeStationName,
  timestamp,
  COALESCE(updated_at, timestamp) as updatedAt,
  resolved_at as resolvedAt,
  closed_at as closedAt,
  merged_into_incident_id as mergedIntoIncidentId,
  timeline,
  COALESCE(ping_count, 1) as pingCount,
  COALESCE(call_attempts, 0) as callAttempts,
  COALESCE(verification_status, 'pending_call') as verificationStatus,
  escalated_at as escalatedAt,
  assigned_team_id as assignedTeamId,
  metadata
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

    const reporter = db.prepare('SELECT district_id as districtId, city_id as cityId, police_station_id as policeStationId FROM users WHERE id = ?').get(reporterId) as
      | { districtId: string; cityId?: string | null; policeStationId?: string | null }
      | undefined;
    const matchedStation = StationDirectoryService.matchStationByCoords(lat, lng, districtId || reporter?.districtId);
    const resolvedDistrictId = districtId || matchedStation?.districtId || reporter?.districtId || getActiveDistrictId();
    const resolvedStationId = matchedStation?.stationId || reporter?.policeStationId || null;
    const stationDetails = resolvedStationId ? StationDirectoryService.getStationById(resolvedStationId) : null;
    const resolvedStationName = matchedStation?.stationName || stationDetails?.name || null;
    const resolvedCityId = matchedStation?.cityId || stationDetails?.cityId || reporter?.cityId || null;
    const resolvedCityName =
      matchedStation?.cityName ||
      stationDetails?.cityName ||
      (resolvedCityId ? StationDirectoryService.getCityById(resolvedCityId)?.name || null : null);

    const initialEvent: TimelineEntry = {
      timestamp,
      lat,
      lng,
      event: `Incident created: "${title}" reported by user ID ${reporterId}`
    };
    const timeline = JSON.stringify([initialEvent]);

    const referenceNumber = generateReferenceNumber(id);
    const urgency = mapPriorityToUrgency(priority);
    const lifecycleState: IncidentLifecycleState = resolvedStationId ? 'assigned_to_station' : resolvedCityId ? 'assigned_to_city' : 'received';

    const insert = db.prepare(`
      INSERT INTO incidents (
        id, reference_number, title, description, category, source_classification,
        priority, status, lifecycle_state, urgency, confidence, delivery_status,
        location_lat, location_lng, location_timestamp, reporter_id, assignee_id,
        district_id, city_id, city_name, police_station_id, police_station_name,
        timestamp, updated_at, timeline
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown', 'backend_received', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insert.run(
      id,
      referenceNumber,
      title,
      description,
      priority === 'P1' ? 'emergency' : 'incident',
      reporter ? 'officer_field' : 'operator_manual',
      priority,
      'Open',
      lifecycleState,
      urgency,
      lat,
      lng,
      timestamp,
      reporterId,
      null,
      resolvedDistrictId,
      resolvedCityId,
      resolvedCityName,
      resolvedStationId,
      resolvedStationName,
      timestamp,
      timestamp,
      timeline
    );
    AuditService.log(reporter ? reporterId : null, `Incident spawned: [${priority}] "${title}" (ID: ${id})`, null, resolvedDistrictId);

    this.appendTimelineRecord({
      incidentId: id,
      districtId: resolvedDistrictId,
      cityId: resolvedCityId,
      policeStationId: resolvedStationId,
      actorId: reporterId,
      eventType: 'incident.created',
      summary: `Incident ${referenceNumber} created (${priority}/${urgency}): "${title}"`,
      details: { priority, urgency, lifecycleState, lat, lng },
      occurredAt: timestamp
    });

    const created = this.getIncidentById(id)!;

    if (resolvedStationId && resolvedStationName) {
      this.emitAutoDispatchBriefing(created, resolvedDistrictId, resolvedStationId, resolvedStationName, reporterId);
    }

    CloudSyncService.enqueue('incident', id, resolvedDistrictId, created);
    return created;
  }

  /**
   * Idempotent upsert & ID-based merge for offline-created and peer-relayed field incidents.
   * Preserves client-generated incident IDs so multiple phones relaying the same incident merge cleanly.
   */
  static upsertOfflineIncident(input: {
    id?: string;
    idempotencyKey?: string;
    incidentType?: string;
    title: string;
    description?: string;
    priority?: 'P1' | 'P2' | 'P3' | 'P4';
    lat?: number | null;
    lng?: number | null;
    peopleAffected?: number | null;
    photoData?: string | null;
    reporterId: string;
    districtId?: string;
    timestamp?: number;
    relayedVia?: string[] | string | null;
    sourceDeviceId?: string | null;
  }): { incident: Incident; created: boolean; deduplicated: boolean } {
    const cleanId = (input.id || '').trim() || `inc_${crypto.randomUUID()}`;
    const cleanIdem = (input.idempotencyKey || '').trim() || cleanId;
    const timestamp = normalizeEpochMs(input.timestamp);
    const now = Date.now();
    const lat = typeof input.lat === 'number' && Number.isFinite(input.lat) ? input.lat : null;
    const lng = typeof input.lng === 'number' && Number.isFinite(input.lng) ? input.lng : null;
    const peopleAffected =
      typeof input.peopleAffected === 'number' && Number.isFinite(input.peopleAffected)
        ? Math.max(0, Math.round(input.peopleAffected))
        : 0;
    const incidentType = (input.incidentType || 'other').trim() || 'other';
    const photoData = typeof input.photoData === 'string' && input.photoData.trim() ? input.photoData.trim() : null;
    const priority: Incident['priority'] =
      input.priority && ['P1', 'P2', 'P3', 'P4'].includes(input.priority)
        ? input.priority
        : peopleAffected >= 10 || incidentType === 'collapse' || incidentType === 'fire'
          ? 'P1'
          : peopleAffected >= 3 || incidentType === 'medical' || incidentType === 'accident' || incidentType === 'flood'
            ? 'P2'
            : 'P3';

    const existingRow = db
      .prepare(
        `SELECT ${INCIDENT_SELECT_COLUMNS}
         FROM incidents
         WHERE id = ? OR (idempotency_key IS NOT NULL AND idempotency_key = ?)
         LIMIT 1`
      )
      .get(cleanId, cleanIdem) as Incident | undefined;

    if (existingRow) {
      const mergedPeopleAffected = Math.max(existingRow.peopleAffected ?? 0, peopleAffected);
      const mergedDescription =
        existingRow.description && existingRow.description.trim().length >= (input.description || '').trim().length
          ? existingRow.description
          : (input.description || existingRow.description || '').trim();
      const mergedPhoto = existingRow.photoData || photoData;
      const mergedLat = existingRow.locationLat ?? lat;
      const mergedLng = existingRow.locationLng ?? lng;
      const mergedType = existingRow.incidentType || incidentType;

      const relayLabel = Array.isArray(input.relayedVia)
        ? input.relayedVia.join(' -> ')
        : typeof input.relayedVia === 'string' && input.relayedVia.trim()
          ? input.relayedVia.trim()
          : input.sourceDeviceId || 'peer_sync';

      const timeline = parseTimelineSafe(existingRow.timeline);
      const mergeNote = `Merged duplicate sync by ID (${cleanId}) via ${relayLabel}`;
      if (!timeline.some(t => t.event === mergeNote)) {
        timeline.push({
          timestamp: now,
          lat: mergedLat,
          lng: mergedLng,
          event: mergeNote
        });
      }

      db.prepare(`
        UPDATE incidents
        SET incident_type = COALESCE(incident_type, ?),
            people_affected = ?,
            description = ?,
            photo_data = COALESCE(photo_data, ?),
            location_lat = COALESCE(location_lat, ?),
            location_lng = COALESCE(location_lng, ?),
            updated_at = ?,
            timeline = ?
        WHERE id = ?
      `).run(
        mergedType,
        mergedPeopleAffected,
        mergedDescription,
        mergedPhoto,
        mergedLat,
        mergedLng,
        now,
        JSON.stringify(timeline),
        existingRow.id
      );

      this.appendTimelineRecord({
        incidentId: existingRow.id,
        districtId: existingRow.districtId,
        cityId: existingRow.cityId || null,
        policeStationId: existingRow.policeStationId || null,
        actorId: input.reporterId,
        eventType: 'incident.merged_by_id',
        summary: mergeNote,
        details: { id: cleanId, idempotencyKey: cleanIdem, peopleAffected: mergedPeopleAffected, relayLabel },
        occurredAt: now
      });

      if (photoData) {
        const evId = `ev_${existingRow.id}_photo`;
        const cleanB64 = photoData.includes(',') ? photoData.split(',')[1] : photoData;
        const hash = crypto.createHash('sha256').update(Buffer.from(cleanB64, 'base64')).digest('hex');
        db.prepare(`
          INSERT OR IGNORE INTO evidence (
            id, officer_id, incident_id, idempotency_key, district_id, description, file_path, hash, hash_verified, location_lat, location_lng, timestamp
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
        `).run(
          evId,
          input.reporterId,
          existingRow.id,
          evId,
          existingRow.districtId,
          `Offline incident photo (${mergedType})`,
          photoData,
          hash,
          mergedLat,
          mergedLng,
          timestamp
        );
      }

      const merged = this.getIncidentById(existingRow.id)!;
      return { incident: merged, created: false, deduplicated: true };
    }

    const reporter = db
      .prepare('SELECT district_id as districtId, city_id as cityId, police_station_id as policeStationId FROM users WHERE id = ?')
      .get(input.reporterId) as
      | { districtId: string; cityId?: string | null; policeStationId?: string | null }
      | undefined;

    const matchedStation = StationDirectoryService.matchStationByCoords(lat, lng, input.districtId || reporter?.districtId);
    const resolvedDistrictId = input.districtId || matchedStation?.districtId || reporter?.districtId || getActiveDistrictId();
    const resolvedStationId = matchedStation?.stationId || reporter?.policeStationId || null;
    const stationDetails = resolvedStationId ? StationDirectoryService.getStationById(resolvedStationId) : null;
    const resolvedStationName = matchedStation?.stationName || stationDetails?.name || null;
    const resolvedCityId = matchedStation?.cityId || stationDetails?.cityId || reporter?.cityId || null;
    const resolvedCityName =
      matchedStation?.cityName ||
      stationDetails?.cityName ||
      (resolvedCityId ? StationDirectoryService.getCityById(resolvedCityId)?.name || null : null);

    const referenceNumber = generateReferenceNumber(cleanId);
    const urgency = mapPriorityToUrgency(priority);
    const lifecycleState: IncidentLifecycleState = resolvedStationId
      ? 'assigned_to_station'
      : resolvedCityId
        ? 'assigned_to_city'
        : 'received';

    const relayNote = input.relayedVia
      ? ` (relayed via ${Array.isArray(input.relayedVia) ? input.relayedVia.join(' -> ') : input.relayedVia})`
      : '';
    const initialTimeline: TimelineEntry[] = [
      {
        timestamp,
        lat,
        lng,
        event: `Offline incident recorded [${incidentType}] (${peopleAffected} affected)${relayNote}`
      }
    ];

    const metadataJson = JSON.stringify({
      incidentType,
      peopleAffected,
      relayedVia: input.relayedVia ?? null,
      sourceDeviceId: input.sourceDeviceId ?? null,
      offlineRecordedAt: timestamp
    });

    db.prepare(`
      INSERT INTO incidents (
        id, reference_number, title, description, category, incident_type, people_affected, photo_data, idempotency_key,
        source_classification, priority, status, lifecycle_state, urgency, confidence, delivery_status,
        location_lat, location_lng, location_timestamp, reporter_id, assignee_id,
        district_id, city_id, city_name, police_station_id, police_station_name,
        timestamp, updated_at, timeline, metadata
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Open', ?, ?, 'unknown', 'backend_received', ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      cleanId,
      referenceNumber,
      input.title,
      (input.description || '').trim(),
      incidentType,
      incidentType,
      peopleAffected,
      photoData,
      cleanIdem,
      'officer_field',
      priority,
      lifecycleState,
      urgency,
      lat,
      lng,
      timestamp,
      input.reporterId,
      resolvedDistrictId,
      resolvedCityId,
      resolvedCityName,
      resolvedStationId,
      resolvedStationName,
      timestamp,
      now,
      JSON.stringify(initialTimeline),
      metadataJson
    );

    if (photoData) {
      const evId = `ev_${cleanId}_photo`;
      const cleanB64 = photoData.includes(',') ? photoData.split(',')[1] : photoData;
      const hash = crypto.createHash('sha256').update(Buffer.from(cleanB64, 'base64')).digest('hex');
      db.prepare(`
        INSERT OR IGNORE INTO evidence (
          id, officer_id, incident_id, idempotency_key, district_id, description, file_path, hash, hash_verified, location_lat, location_lng, timestamp
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
      `).run(
        evId,
        input.reporterId,
        cleanId,
        evId,
        resolvedDistrictId,
        `Offline incident photo (${incidentType})`,
        photoData,
        hash,
        lat,
        lng,
        timestamp
      );
    }

    AuditService.log(
      reporter ? input.reporterId : null,
      `Offline incident synced: [${priority}/${incidentType}] "${input.title}" (${peopleAffected} affected, ID: ${cleanId})`,
      null,
      resolvedDistrictId
    );

    this.appendTimelineRecord({
      incidentId: cleanId,
      districtId: resolvedDistrictId,
      cityId: resolvedCityId,
      policeStationId: resolvedStationId,
      actorId: input.reporterId,
      eventType: 'incident.created',
      summary: `Incident ${referenceNumber} created (${incidentType}, ${peopleAffected} affected)${relayNote}`,
      details: { priority, urgency, lifecycleState, incidentType, peopleAffected, lat, lng, relayedVia: input.relayedVia ?? null },
      occurredAt: timestamp
    });

    const created = this.getIncidentById(cleanId)!;
    if (resolvedStationId && resolvedStationName) {
      this.emitAutoDispatchBriefing(created, resolvedDistrictId, resolvedStationId, resolvedStationName, input.reporterId);
    }
    CloudSyncService.enqueue('incident', cleanId, resolvedDistrictId, created);
    return { incident: created, created: true, deduplicated: false };
  }

  static createOperationalIncident(input: {
    id?: string;
    title: string;
    description: string;
    category?: string | null;
    sourceClassification?: EventSourceType | string | null;
    priority?: Incident['priority'];
    urgency?: IncidentUrgency;
    confidence?: IncidentConfidence;
    deliveryStatus?: DeliveryStatus;
    lifecycleState?: IncidentLifecycleState;
    lat?: number | null;
    lng?: number | null;
    locationAccuracy?: number | null;
    locationTimestamp?: number | null;
    reporterId: string;
    districtId?: string;
    cityId?: string | null;
    cityName?: string | null;
    policeStationId?: string | null;
    policeStationName?: string | null;
    timestamp?: number;
    actorId?: string | null;
    metadata?: unknown;
  }): Incident {
    const id = input.id?.trim() || `inc_${crypto.randomUUID()}`;
    const timestamp = normalizeEpochMs(input.timestamp);
    const lat = typeof input.lat === 'number' && Number.isFinite(input.lat) ? input.lat : null;
    const lng = typeof input.lng === 'number' && Number.isFinite(input.lng) ? input.lng : null;

    const matchedStation =
      (!input.policeStationId || !input.districtId) && hasUsableCoords(lat, lng)
        ? StationDirectoryService.matchStationByCoords(lat, lng, input.districtId)
        : null;

    const resolvedDistrictId = input.districtId || matchedStation?.districtId || getActiveDistrictId();
    const resolvedStationId = input.policeStationId ?? matchedStation?.stationId ?? null;
    const stationObj = resolvedStationId ? StationDirectoryService.getStationById(resolvedStationId) : null;
    const resolvedStationName = input.policeStationName ?? stationObj?.name ?? matchedStation?.stationName ?? null;
    const resolvedCityId = input.cityId !== undefined ? input.cityId : stationObj?.cityId ?? matchedStation?.cityId ?? null;
    const resolvedCityName =
      input.cityName ??
      (resolvedCityId ? StationDirectoryService.getCityById(resolvedCityId)?.name : null) ??
      matchedStation?.cityName ??
      null;

    const urgency: IncidentUrgency =
      input.urgency || (input.priority ? mapPriorityToUrgency(input.priority) : 'medium');
    const priority: Incident['priority'] = input.priority || mapUrgencyToPriority(urgency);
    // Safety invariant: automated ingestion never starts as 'verified' or 'confirmed'
    const safeConfidence: IncidentConfidence =
      input.confidence && input.confidence !== 'verified' ? input.confidence : 'unknown';
    const lifecycleState: IncidentLifecycleState =
      input.lifecycleState && input.lifecycleState !== 'confirmed'
        ? input.lifecycleState
        : 'received';
    const legacyStatus = mapLifecycleToLegacyStatus(lifecycleState);
    const deliveryStatus: DeliveryStatus = input.deliveryStatus || 'backend_received';
    const referenceNumber = generateReferenceNumber(id);
    const timelineJson = JSON.stringify([
      {
        timestamp,
        lat,
        lng,
        event: `Operational incident ${referenceNumber} created (${input.sourceClassification || 'system'})`
      }
    ]);
    const metadataStr =
      input.metadata === undefined
        ? null
        : typeof input.metadata === 'string'
          ? input.metadata
          : JSON.stringify(input.metadata);

    db.prepare(`
      INSERT INTO incidents (
        id, reference_number, title, description, category, source_classification,
        priority, status, lifecycle_state, urgency, confidence, delivery_status,
        location_lat, location_lng, location_accuracy, location_timestamp,
        reporter_id, assignee_id, district_id, city_id, city_name,
        police_station_id, police_station_name, timestamp, updated_at, timeline, metadata
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      referenceNumber,
      input.title,
      input.description,
      input.category || 'emergency',
      input.sourceClassification || 'system',
      priority,
      legacyStatus,
      lifecycleState,
      urgency,
      safeConfidence,
      deliveryStatus,
      lat,
      lng,
      input.locationAccuracy ?? null,
      input.locationTimestamp ? normalizeEpochMs(input.locationTimestamp) : timestamp,
      input.reporterId,
      resolvedDistrictId,
      resolvedCityId,
      resolvedCityName,
      resolvedStationId,
      resolvedStationName,
      timestamp,
      timestamp,
      timelineJson,
      metadataStr
    );

    this.appendTimelineRecord({
      incidentId: id,
      districtId: resolvedDistrictId,
      cityId: resolvedCityId,
      policeStationId: resolvedStationId,
      actorId: input.actorId || input.reporterId,
      eventType: 'incident.created',
      summary: `Incident ${referenceNumber} opened (${priority}/${urgency}, confidence=${safeConfidence})`,
      details: {
        referenceNumber,
        sourceClassification: input.sourceClassification || 'system',
        lifecycleState,
        urgency,
        confidence: safeConfidence,
        deliveryStatus
      },
      occurredAt: timestamp
    });

    AuditService.log(
      input.actorId || null,
      `Operational incident created: ${referenceNumber} (${id})`,
      null,
      resolvedDistrictId
    );
    const created = this.getIncidentById(id)!;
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
    const receivedAtMs = Date.now();
    const isStop = input.status === 'stop';
    const locationAccuracy =
      typeof input.locationAccuracy === 'number' && Number.isFinite(input.locationAccuracy)
        ? input.locationAccuracy
        : null;
    const locationStatus =
      typeof input.locationStatus === 'string' && input.locationStatus.trim()
        ? input.locationStatus.trim()
        : lat !== null && lng !== null
          ? locationAccuracy != null && locationAccuracy > 100
            ? 'inaccurate'
            : 'available'
          : 'unavailable';

    const sourceType: EventSourceType =
      input.transport === 'native_sms' || alertId.startsWith('sms-') || trigger.includes('sms')
        ? input.receiverDeviceId || alertId.startsWith('notif-')
          ? 'hero_receiver'
          : 'sms_gateway'
        : alertId.startsWith('notif-') || trigger.includes('receiver')
          ? 'hero_receiver'
          : 'safewalk_app';

    // 0. Check existing event by exact idempotencyKey first for cross-transport / retry deduplication & conflict detection
    if (idempotencyKey) {
      const existingEvt = db
        .prepare(
          `SELECT id, incident_id as incidentId, sender_phone as senderPhone, reporter_id as reporterId,
                  lat, lng, event_type as eventType, source_type as sourceType
           FROM events WHERE idempotency_key = ? LIMIT 1`
        )
        .get(idempotencyKey) as
        | {
            id: string;
            incidentId: string | null;
            senderPhone: string | null;
            reporterId: string | null;
            lat: number | null;
            lng: number | null;
            eventType: string;
            sourceType: string;
          }
        | undefined;

      if (existingEvt && existingEvt.incidentId) {
        const linkedInc = this.getIncidentById(existingEvt.incidentId);
        if (linkedInc) {
          const prevPhoneTail = last10Digits(existingEvt.reporterId || existingEvt.senderPhone || linkedInc.reporterId);
          const nextPhoneTail = last10Digits(userPhone);
          const phoneMismatch =
            prevPhoneTail.length >= 7 && nextPhoneTail.length >= 7 && prevPhoneTail !== nextPhoneTail;
          const coordMismatch =
            lat !== null &&
            lng !== null &&
            existingEvt.lat !== null &&
            existingEvt.lng !== null &&
            (Math.abs(existingEvt.lat - lat) > 0.015 || Math.abs(existingEvt.lng - lng) > 0.015);
          const stopMismatch =
            (isStop && existingEvt.eventType !== 'sos_stop') || (!isStop && existingEvt.eventType === 'sos_stop');

          if (phoneMismatch || coordMismatch || stopMismatch) {
            const reason = `Conflicting SOS payload rejected for idempotencyKey=${idempotencyKey} (${
              phoneMismatch ? 'reporter mismatch' : coordMismatch ? 'coordinate mismatch' : 'signal type mismatch'
            })`;
            this.appendTimelineRecord({
              incidentId: linkedInc.id,
              eventId: existingEvt.id,
              districtId: linkedInc.districtId,
              cityId: linkedInc.cityId || null,
              policeStationId: linkedInc.policeStationId || null,
              actorId: null,
              actorName: sourceType,
              actorRole: 'system',
              eventType: 'sos.payload_conflict',
              summary: reason,
              details: { idempotencyKey, sourceType, transport: input.transport || null },
              occurredAt: receivedAtMs
            });
            AuditService.log(null, reason, null, linkedInc.districtId);
            return {
              incident: linkedInc,
              eventId: existingEvt.id,
              created: false,
              isStop,
              autoEscalated: false,
              deduplicated: false,
              conflict: true,
              conflictReason: reason,
              receivedAt: receivedAtMs
            };
          }

          return {
            incident: linkedInc,
            eventId: existingEvt.id,
            created: false,
            isStop,
            autoEscalated: false,
            deduplicated: true,
            receivedAt: receivedAtMs
          };
        }
      }
    }

    let existing = this.getIncidentById(alertId);

    // Group sequential non-UUID SMS/notification alerts from the same phone into one active SOS session box
    // NEVER merge distinct explicit app SOS IDs or inactive/resolved incidents.
    const phoneTail = last10Digits(userPhone);
    if (!existing && phoneTail.length >= 7 && (alertId.startsWith('notif-') || alertId.startsWith('sms-') || alertId.startsWith('phone-'))) {
      const openCandidates = db.prepare(`
        SELECT ${INCIDENT_SELECT_COLUMNS}
        FROM incidents
        WHERE priority = 'P1' AND status IN ('Open', 'Dispatched') AND merged_into_incident_id IS NULL
        ORDER BY timestamp DESC
        LIMIT 80
      `).all() as Incident[];
      const activeForPhone = openCandidates.find(
        cand =>
          cand.verificationStatus !== 'safe' &&
          cand.lifecycleState !== 'accidental_cancelled' &&
          cand.lifecycleState !== 'unable_to_verify' &&
          last10Digits(cand.reporterId) === phoneTail
      );
      if (activeForPhone) {
        existing = activeForPhone;
        alertId = activeForPhone.id;
      }
    }

    if (!existing) {
      const safePreferredDistrict =
        input.districtId &&
        db.prepare('SELECT 1 as ok FROM districts WHERE id = ?').get(input.districtId)
          ? input.districtId
          : undefined;
      const matchedStation = StationDirectoryService.matchStationByCoords(lat, lng, safePreferredDistrict);
      const resolvedDistrictId =
        safePreferredDistrict || matchedStation?.districtId || this.findNearestDistrictId(lat, lng);
      const resolvedStationId = matchedStation?.stationId || null;
      const resolvedStationName = matchedStation?.stationName || null;
      const resolvedCityId = matchedStation?.cityId || null;
      const resolvedCityName = matchedStation?.cityName || null;

      const routingStatus: SosRoutingStatus =
        lat == null || lng == null
          ? 'unresolved_missing_location'
          : matchedStation?.isCampusDemoWorkspace
            ? 'campus_demo_routed'
            : matchedStation && !matchedStation.cityResolved
              ? 'unresolved_unmapped_station'
              : !matchedStation
                ? 'review_required'
                : 'resolved';

      const intakeMetadata = {
        sourceApp: input.sourceApp || 'safewalk',
        transport: input.transport || (sourceType === 'safewalk_app' ? 'https_direct' : 'native_sms'),
        locationAccuracy,
        locationStatus,
        routingStatus,
        routingBasis: matchedStation?.routingBasis || (lat == null || lng == null ? 'no_coordinates' : 'unmatched'),
        isCampusDemoWorkspace: Boolean(matchedStation?.isCampusDemoWorkspace),
        campusNotice: matchedStation?.isCampusDemoWorkspace ? 'Campus Test / Hackathon Workspace' : undefined,
        citizenDeviceId: input.citizenDeviceId || null,
        receiverDeviceId: input.receiverDeviceId || null,
        originalCaptureAt: timestampMs,
        receiverCapturedAt: capturedAtMs !== timestampMs ? capturedAtMs : null,
        backendReceivedAt: receivedAtMs
      };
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
        sourceType,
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
      const referenceNumber = generateReferenceNumber(alertId);
      const initialLifecycle: IncidentLifecycleState = isStop ? 'accidental_cancelled' : 'pending_verification';

      db.prepare(`
        INSERT INTO incidents (
          id, reference_number, title, description, category, source_classification,
          priority, status, lifecycle_state, urgency, confidence, delivery_status,
          location_lat, location_lng, location_timestamp,
          reporter_id, assignee_id, district_id, city_id, city_name,
          police_station_id, police_station_name, timestamp, updated_at, timeline,
          ping_count, call_attempts, verification_status, escalated_at, assigned_team_id, metadata
        )
        VALUES (?, ?, ?, ?, 'sos', ?, 'P1', 'Open', ?, 'critical', 'low', 'backend_received', ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, NULL, NULL, ?)
      `).run(
        alertId,
        referenceNumber,
        title,
        description,
        sourceType,
        initialLifecycle,
        lat,
        lng,
        capturedAtMs,
        userPhone,
        resolvedDistrictId,
        resolvedCityId,
        resolvedCityName,
        resolvedStationId,
        resolvedStationName,
        timestampMs,
        receivedAtMs,
        timelineJson,
        initialVerificationStatus,
        JSON.stringify(intakeMetadata)
      );

      const evtId = `evt_${crypto.randomUUID()}`;
      db.prepare(`
        INSERT OR IGNORE INTO events (
          id, idempotency_key, source_type, source_event_id, sender_device_id, sender_phone, reporter_id,
          incident_id, district_id, city_id, city_name, police_station_id, police_station_name,
          event_type, title, description, lat, lng, location_accuracy, location_timestamp,
          urgency_hint, confidence_hint, delivery_status, delivery_attempts,
          correlation_status, correlation_reason, payload_json, occurred_at, received_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'critical', 'low', 'backend_received', 1, 'standalone_incident', ?, ?, ?, ?)
      `).run(
        evtId,
        idempotencyKey || null,
        sourceType,
        input.alertId.trim(),
        input.receiverDeviceId || input.citizenDeviceId || null,
        userPhone !== 'anonymous' ? userPhone : null,
        userPhone,
        alertId,
        resolvedDistrictId,
        resolvedCityId,
        resolvedCityName,
        resolvedStationId,
        resolvedStationName,
        isStop ? 'sos_stop' : 'sos_trigger',
        title,
        description,
        lat,
        lng,
        locationAccuracy,
        capturedAtMs,
        `Created distinct SOS incident ${alertId} (routing=${routingStatus}; unverified until human confirms)`,
        JSON.stringify(intakeMetadata),
        timestampMs,
        receivedAtMs
      );

      this.appendTimelineRecord({
        incidentId: alertId,
        eventId: evtId,
        districtId: resolvedDistrictId,
        cityId: resolvedCityId,
        policeStationId: resolvedStationId,
        actorId: userPhone,
        actorName: userPhone,
        actorRole: sourceType,
        eventType: isStop ? 'sos.stop_received' : 'sos.opened',
        summary: initialEntry.event,
        details: { alertId: input.alertId.trim(), trigger, lat, lng, sourceType, routingStatus },
        occurredAt: timestampMs
      });

      AuditService.log(
        null,
        `SafeWalk P1 SOS opened: alertId=${alertId} routing=${routingStatus} transport=${intakeMetadata.transport}`,
        null,
        resolvedDistrictId
      );

      const created = this.getIncidentById(alertId)!;
      if (!isStop && resolvedStationId && resolvedStationName) {
        const availableOfficer = db.prepare(`
          SELECT id, name
          FROM users
          WHERE police_station_id = ? AND role = 'officer' AND lower(status) IN ('available', 'patrolling', 'online')
          ORDER BY last_heartbeat DESC
          LIMIT 1
        `).get(resolvedStationId) as { id: string; name: string } | undefined;

        const autoAssigneeType = availableOfficer ? 'officer' : 'station';
        const autoAssigneeId = availableOfficer ? availableOfficer.id : resolvedStationId;
        const autoAssigneeName = availableOfficer ? availableOfficer.name : resolvedStationName;

        db.prepare(`
          INSERT OR IGNORE INTO dispatch_assignments (
            id, incident_id, district_id, city_id, city_name, police_station_id, police_station_name,
            assignee_type, assignee_id, assignee_name, assigned_by, assigned_by_role,
            status, priority, notes, assigned_at, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'system_auto_router', 'state_admin', 'assigned', 'P1', ?, ?, ?)
        `).run(
          `asg_auto_${alertId}_${resolvedStationId}`,
          alertId,
          resolvedDistrictId,
          resolvedCityId,
          resolvedCityName,
          resolvedStationId,
          resolvedStationName,
          autoAssigneeType,
          autoAssigneeId,
          autoAssigneeName,
          `Auto-assigned by exact GPS coordinates to ${autoAssigneeName}`,
          receivedAtMs,
          receivedAtMs
        );

        this.emitAutoDispatchBriefing(
          created,
          resolvedDistrictId,
          resolvedStationId,
          resolvedStationName,
          null,
          'GPS coordinates auto-matched and auto-assigned directly to nearest Police Station & District HQ.'
        );
      }
      CloudSyncService.enqueue('incident', alertId, resolvedDistrictId, created);
      void CloudSyncService.pushSingleIncidentDirect(created);

      return {
        incident: created,
        eventId: evtId,
        created: true,
        isStop,
        autoEscalated: false,
        deduplicated: false,
        routingStatus,
        receivedAt: receivedAtMs
      };
    }

    // Existing incident: check conflicting reporter or coordinates for same explicit alertId
    const existingPhoneTail = last10Digits(existing.reporterId);
    if (existingPhoneTail.length >= 7 && phoneTail.length >= 7 && existingPhoneTail !== phoneTail) {
      const reason = `Conflicting reporter phone for SOS alertId=${alertId}; original incident preserved`;
      this.appendTimelineRecord({
        incidentId: alertId,
        districtId: existing.districtId,
        cityId: existing.cityId || null,
        policeStationId: existing.policeStationId || null,
        actorId: null,
        actorName: sourceType,
        actorRole: 'system',
        eventType: 'sos.payload_conflict',
        summary: reason,
        details: { alertId, sourceType },
        occurredAt: receivedAtMs
      });
      AuditService.log(null, reason, null, existing.districtId);
      return {
        incident: existing,
        created: false,
        isStop,
        autoEscalated: false,
        deduplicated: false,
        conflict: true,
        conflictReason: reason,
        receivedAt: receivedAtMs
      };
    }

    // Existing incident: check strict idempotency & cross-transport convergence (HTTPS <-> SMS/Receiver)
    const timeline = parseTimelineSafe(existing.timeline);
    const eventLabel = isStop
      ? 'Citizen Stop SOS (HERO-STOP): Reporter marked Safe (Call to verify)'
      : 'Location Ping';

    const isCrossTransportOrReplayDuplicate = timeline.some(entry => {
      if (idempotencyKey && entry.idempotencyKey && entry.idempotencyKey === idempotencyKey) {
        return true;
      }
      if (
        entry.timestamp === timestampMs &&
        entry.event === eventLabel &&
        (entry.lat ?? null) === lat &&
        (entry.lng ?? null) === lng &&
        (entry.rawMessage ?? undefined) === rawMessage
      ) {
        return true;
      }
      const isDifferentTransport = Boolean(entry.sourceType && entry.sourceType !== sourceType);
      if (!isDifferentTransport) {
        return false;
      }
      const sameSignalKind = Boolean(entry.isStopSignal) === isStop;
      const closeTime = Math.abs(entry.timestamp - timestampMs) <= 25_000;
      const bothMissingCoords =
        (entry.lat ?? null) === null && lat === null && (entry.lng ?? null) === null && lng === null;
      const sameCoords =
        entry.lat != null &&
        entry.lng != null &&
        lat != null &&
        lng != null &&
        Math.abs(entry.lat - lat) <= 0.002 &&
        Math.abs(entry.lng - lng) <= 0.002;
      return sameSignalKind && closeTime && (bothMissingCoords || sameCoords);
    });

    if (isCrossTransportOrReplayDuplicate) {
      return {
        incident: existing,
        created: false,
        isStop,
        autoEscalated: false,
        deduplicated: true,
        receivedAt: receivedAtMs
      };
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
    const nextCityId = existing.cityId || rematchedStation?.cityId || null;
    const nextCityName = existing.cityName || rematchedStation?.cityName || null;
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
      sourceType,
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
    const nowUpdate = Date.now();
    const nextLifecycle: IncidentLifecycleState =
      isStop && existing.status === 'Open'
        ? 'accidental_cancelled'
        : (existing.lifecycleState || 'pending_verification');

    db.prepare(`
      UPDATE incidents
      SET description = ?, location_lat = ?, location_lng = ?,
          location_timestamp = COALESCE(?, location_timestamp),
          reporter_id = ?, district_id = ?,
          city_id = ?, city_name = ?,
          police_station_id = ?, police_station_name = ?,
          lifecycle_state = ?, updated_at = ?,
          timeline = ?, ping_count = ?, verification_status = ?, escalated_at = ?
      WHERE id = ?
    `).run(
      nextDescription,
      nextLat,
      nextLng,
      lat !== null && lng !== null ? capturedAtMs : null,
      nextReporter,
      nextDistrictId,
      nextCityId,
      nextCityName,
      nextStationId,
      nextStationName,
      nextLifecycle,
      nowUpdate,
      nextTimelineJson,
      nextPingCount,
      nextVerificationStatus,
      nextEscalatedAt,
      alertId
    );

    const pingEventId = `evt_${crypto.randomUUID()}`;
    const pingMeta = {
      sourceApp: input.sourceApp || 'safewalk',
      transport: input.transport || (sourceType === 'safewalk_app' ? 'https_direct' : 'native_sms'),
      locationAccuracy,
      locationStatus,
      citizenDeviceId: input.citizenDeviceId || null,
      receiverDeviceId: input.receiverDeviceId || null,
      originalCaptureAt: timestampMs,
      receiverCapturedAt: capturedAtMs !== timestampMs ? capturedAtMs : null,
      backendReceivedAt: receivedAtMs,
      deliveryStage: 'backend_received'
    };
    db.prepare(`
      INSERT OR IGNORE INTO events (
        id, idempotency_key, source_type, source_event_id, sender_device_id, sender_phone, reporter_id,
        incident_id, district_id, city_id, city_name, police_station_id, police_station_name,
        event_type, description, lat, lng, location_accuracy, location_timestamp,
        urgency_hint, delivery_status, delivery_attempts,
        correlation_status, correlation_reason, payload_json, occurred_at, received_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'critical', 'backend_received', 1, 'auto_correlated', ?, ?, ?, ?)
    `).run(
      pingEventId,
      idempotencyKey || null,
      sourceType,
      input.alertId.trim(),
      input.receiverDeviceId || input.citizenDeviceId || null,
      userPhone !== 'anonymous' ? userPhone : null,
      nextReporter,
      alertId,
      nextDistrictId,
      nextCityId,
      nextCityName,
      nextStationId,
      nextStationName,
      isStop ? 'sos_stop' : 'sos_ping',
      rawMessage || eventLabel,
      lat,
      lng,
      locationAccuracy,
      capturedAtMs,
      `Correlated to active SOS session ${alertId}`,
      JSON.stringify(pingMeta),
      timestampMs,
      nowUpdate
    );

    this.appendTimelineRecord({
      incidentId: alertId,
      eventId: pingEventId,
      districtId: nextDistrictId,
      cityId: nextCityId,
      policeStationId: nextStationId,
      actorId: nextReporter,
      actorName: nextReporter,
      actorRole: sourceType,
      eventType: autoEscalated ? 'sos.auto_escalated' : isStop ? 'sos.stop_received' : 'sos.ping_received',
      summary: autoEscalated
        ? `Auto-escalated after ${nextPingCount} unstopped pings (confidence remains unverified until operator verification)`
        : eventLabel,
      details: { pingCount: nextPingCount, lat, lng, autoEscalated },
      occurredAt: timestampMs
    });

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

    return {
      incident: updated,
      eventId: pingEventId,
      created: false,
      isStop,
      autoEscalated,
      deduplicated: false,
      receivedAt: receivedAtMs
    };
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
    const incident = db
      .prepare('SELECT id, district_id as districtId, city_id as cityId, city_name as cityName, police_station_id as policeStationId, police_station_name as policeStationName, priority FROM incidents WHERE id = ?')
      .get(incidentId) as
      | {
          id: string;
          districtId: string;
          cityId?: string | null;
          cityName?: string | null;
          policeStationId?: string | null;
          policeStationName?: string | null;
          priority: Incident['priority'];
        }
      | undefined;
    const officer = db
      .prepare('SELECT name, district_id as districtId, city_id as cityId, police_station_id as policeStationId, team_id as teamId FROM users WHERE id = ?')
      .get(assigneeId) as
      | { name: string; districtId: string; cityId?: string | null; policeStationId?: string | null; teamId: string | null }
      | undefined;

    if (!incident || !officer) return null;

    const now = Date.now();
    const resolvedTeamId = teamId !== undefined ? teamId : officer.teamId;
    const assignmentId = `asn_${crypto.randomUUID()}`;
    const resolvedStationId = incident.policeStationId || officer.policeStationId || null;
    const resolvedCityId = incident.cityId || officer.cityId || null;

    db.prepare("UPDATE users SET status = 'Assigned' WHERE id = ?").run(assigneeId);
    db.prepare(`
      UPDATE incidents
      SET assignee_id = ?,
          status = 'Dispatched',
          lifecycle_state = CASE WHEN lifecycle_state IN ('on_scene', 'resolved', 'closed') THEN lifecycle_state ELSE 'dispatched' END,
          verification_status = 'dispatched_rescue',
          assigned_team_id = ?,
          updated_at = ?
      WHERE id = ?
    `).run(assigneeId, resolvedTeamId || null, now, incidentId);

    db.prepare(`
      INSERT INTO dispatch_assignments (
        id, incident_id, district_id, city_id, city_name, police_station_id, police_station_name,
        assignee_type, assignee_id, assignee_name, assigned_by, status, priority,
        notes, assigned_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, 'officer', ?, ?, ?, 'assigned', ?, 'Dispatched via legacy officer dispatch endpoint', ?, ?)
    `).run(
      assignmentId,
      incidentId,
      incident.districtId,
      resolvedCityId,
      incident.cityName || null,
      resolvedStationId,
      incident.policeStationName || null,
      assigneeId,
      officer.name,
      assignerId,
      incident.priority || 'P1',
      now,
      now
    );

    this.addTimelineEvent(
      incidentId,
      `Rescue/Police Officer ${officer.name} dispatched by Command (ID: ${assignerId})`,
      { verificationStatus: 'dispatched_rescue', assignedTeamId: resolvedTeamId || null }
    );
    this.appendTimelineRecord({
      incidentId,
      assignmentId,
      districtId: incident.districtId,
      cityId: resolvedCityId,
      policeStationId: resolvedStationId,
      actorId: assignerId,
      eventType: 'assignment.created',
      summary: `Officer ${officer.name} (${assigneeId}) assigned (${assignmentId})`,
      details: { assignmentId, assigneeId, assigneeName: officer.name, teamId: resolvedTeamId || null },
      occurredAt: now
    });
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

    const now = Date.now();
    const nextCalls =
      action === 'calling' || action === 'no_response'
        ? (existing.callAttempts ?? 0) + 1
        : existing.callAttempts ?? 0;
    const validActor = db.prepare('SELECT id, name, role FROM users WHERE id = ?').get(actorId) as
      | { id: string; name: string; role: UserRole }
      | undefined;

    if (action === 'safe') {
      db.prepare(`
        UPDATE incidents
        SET status = 'Closed',
            lifecycle_state = 'accidental_cancelled',
            verification_status = 'safe',
            call_attempts = ?,
            closed_at = COALESCE(closed_at, ?),
            updated_at = ?
        WHERE id = ?
      `).run(nextCalls, now, now, incidentId);
      db.prepare(`
        INSERT INTO incident_verifications (
          id, incident_id, district_id, city_id, police_station_id, action,
          previous_confidence, new_confidence, previous_lifecycle_state, new_lifecycle_state,
          notes, verified_by, verified_by_name, verified_by_role, created_at
        )
        VALUES (?, ?, ?, ?, ?, 'mark_safe', ?, ?, ?, 'accidental_cancelled', ?, ?, ?, ?, ?)
      `).run(
        `ver_${crypto.randomUUID()}`,
        incidentId,
        existing.districtId,
        existing.cityId || null,
        existing.policeStationId || null,
        existing.confidence || 'unknown',
        existing.confidence || 'unknown',
        existing.lifecycleState || 'pending_verification',
        options?.notes || 'Verified safe on call queue',
        actorId,
        validActor?.name || actorId,
        validActor?.role || null,
        now
      );
      this.addTimelineEvent(incidentId, `Reporter confirmed Safe on Receiver Call Queue (${options?.notes || 'Verified safe'})`, {
        reason: 'false_alarm',
        callAttempts: nextCalls,
        verificationStatus: 'safe'
      });
      this.appendTimelineRecord({
        incidentId,
        districtId: existing.districtId,
        cityId: existing.cityId || null,
        policeStationId: existing.policeStationId || null,
        actorId: validActor?.id || actorId,
        actorName: validActor?.name || null,
        actorRole: validActor?.role || null,
        eventType: 'verification.safe_closed',
        summary: `Reporter verified Safe on Call Queue (${options?.notes || 'Verified safe'})`,
        details: { action, callAttempts: nextCalls },
        occurredAt: now
      });
      AuditService.log(validActor?.id || null, `SOS ${incidentId} closed as safe (${actorId}) from Receiver Call Queue`, null, existing.districtId);
    } else if (action === 'calling') {
      db.prepare(`
        UPDATE incidents
        SET verification_status = 'calling',
            lifecycle_state = CASE WHEN lifecycle_state IN ('received', 'unverified') THEN 'pending_verification' ELSE lifecycle_state END,
            call_attempts = ?,
            updated_at = ?
        WHERE id = ?
      `).run(nextCalls, now, incidentId);
      db.prepare(`
        INSERT INTO incident_verifications (
          id, incident_id, district_id, city_id, police_station_id, action,
          previous_confidence, new_confidence, previous_lifecycle_state, new_lifecycle_state,
          notes, verified_by, verified_by_name, verified_by_role, created_at
        )
        VALUES (?, ?, ?, ?, ?, 'call_attempt', ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        `ver_${crypto.randomUUID()}`,
        incidentId,
        existing.districtId,
        existing.cityId || null,
        existing.policeStationId || null,
        existing.confidence || 'unknown',
        existing.confidence || 'unknown',
        existing.lifecycleState || 'pending_verification',
        'pending_verification',
        options?.notes || `Verification call attempt #${nextCalls}`,
        actorId,
        validActor?.name || actorId,
        validActor?.role || null,
        now
      );
      this.addTimelineEvent(incidentId, `Receiver initiated verification call #${nextCalls} to ${existing.reporterId}`, {
        callAttempts: nextCalls,
        verificationStatus: 'calling'
      });
      this.appendTimelineRecord({
        incidentId,
        districtId: existing.districtId,
        cityId: existing.cityId || null,
        policeStationId: existing.policeStationId || null,
        actorId: validActor?.id || actorId,
        eventType: 'verification.call_attempt',
        summary: `Verification call #${nextCalls} initiated`,
        details: { callAttempts: nextCalls },
        occurredAt: now
      });
    } else {
      const escalatedAt = existing.escalatedAt || now;
      const targetDistrict =
        options?.districtId?.trim() ||
        existing.districtId ||
        this.findNearestDistrictId(existing.locationLat, existing.locationLng);
      const matchedStation =
        existing.policeStationId
          ? {
              stationId: existing.policeStationId,
              stationName: existing.policeStationName || existing.policeStationId,
              districtId: targetDistrict,
              cityId: existing.cityId || null,
              cityName: existing.cityName || null
            }
          : StationDirectoryService.matchStationByCoords(existing.locationLat, existing.locationLng, targetDistrict);
      const resolvedStationId = matchedStation?.stationId || null;
      const resolvedStationName = matchedStation?.stationName || null;
      const resolvedCityId = matchedStation?.cityId || null;
      const resolvedCityName = matchedStation?.cityName || null;

      db.prepare(`
        UPDATE incidents
        SET verification_status = 'escalated_state',
            urgency = 'critical',
            call_attempts = ?,
            escalated_at = ?,
            district_id = ?,
            city_id = COALESCE(city_id, ?),
            city_name = COALESCE(city_name, ?),
            police_station_id = COALESCE(police_station_id, ?),
            police_station_name = COALESCE(police_station_name, ?),
            updated_at = ?
        WHERE id = ?
      `).run(nextCalls, escalatedAt, targetDistrict, resolvedCityId, resolvedCityName, resolvedStationId, resolvedStationName, now, incidentId);

      const label =
        action === 'no_response'
          ? `No response on verification call #${nextCalls} — auto-pushed to State Admin, District ${targetDistrict}${resolvedStationName ? ` & ${resolvedStationName} PS` : ''}`
          : `Escalated directly from Receiver — auto-pushed to State Admin, District ${targetDistrict}${resolvedStationName ? ` & ${resolvedStationName} PS` : ''}`;

      this.addTimelineEvent(incidentId, label, {
        callAttempts: nextCalls,
        verificationStatus: 'escalated_state',
        escalatedAt
      });
      this.appendTimelineRecord({
        incidentId,
        districtId: targetDistrict,
        cityId: resolvedCityId || existing.cityId || null,
        policeStationId: resolvedStationId || existing.policeStationId || null,
        actorId: validActor?.id || actorId,
        eventType: 'verification.escalated',
        summary: label,
        details: { action, callAttempts: nextCalls, escalatedAt },
        occurredAt: now
      });
      AuditService.log(validActor?.id || null, `SOS ${incidentId} escalated (${action}, ${actorId}) to State Admin / District ${targetDistrict} / PS ${resolvedStationId || 'none'}`, null, targetDistrict);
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
    const resolvedCityId = matchedStation?.cityId || null;
    const resolvedCityName = matchedStation?.cityName || null;

    const nowRoute = Date.now();
    const routedLifecycle: IncidentLifecycleState = resolvedStationId
      ? 'assigned_to_station'
      : resolvedCityId
        ? 'assigned_to_city'
        : 'triaged';

    db.prepare(`
      UPDATE incidents
      SET district_id = ?,
          city_id = COALESCE(?, city_id),
          city_name = COALESCE(?, city_name),
          police_station_id = COALESCE(?, police_station_id),
          police_station_name = COALESCE(?, police_station_name),
          lifecycle_state = CASE WHEN lifecycle_state IN ('dispatched', 'on_scene', 'resolved', 'closed') THEN lifecycle_state ELSE ? END,
          updated_at = ?,
          verification_status = 'assigned_district'
      WHERE id = ?
    `).run(districtId, resolvedCityId, resolvedCityName, resolvedStationId, resolvedStationName, routedLifecycle, nowRoute, incidentId);

    this.addTimelineEvent(
      incidentId,
      `State Admin routed SOS alert directly to District Command (${districtId})${resolvedStationName ? ` & ${resolvedStationName} PS` : ''}`,
      { verificationStatus: 'assigned_district' }
    );
    this.appendTimelineRecord({
      incidentId,
      districtId,
      cityId: resolvedCityId || existing.cityId || null,
      policeStationId: resolvedStationId || existing.policeStationId || null,
      actorId: adminId,
      eventType: 'incident.routed',
      summary: `Routed incident to District ${districtId}${resolvedStationName ? ` & ${resolvedStationName} PS` : ''}`,
      details: { districtId, cityId: resolvedCityId, policeStationId: resolvedStationId },
      occurredAt: nowRoute
    });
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
  ): { incident: Incident; station: { id: string; name: string; districtId: string; cityId?: string | null; cityName?: string | null }; transferMessage: any } | null {
    const existing = this.getIncidentById(incidentId);
    const station = db.prepare(`
      SELECT ps.id, ps.name, ps.district_id as districtId, ps.city_id as cityId, c.name as cityName
      FROM police_stations ps
      LEFT JOIN cities c ON ps.city_id = c.id
      WHERE ps.id = ?
    `).get(targetStationId) as
      | { id: string; name: string; districtId: string; cityId?: string | null; cityName?: string | null }
      | undefined;

    if (!existing || !station) return null;

    const nowTransfer = Date.now();
    db.prepare(`
      UPDATE incidents
      SET district_id = ?,
          city_id = COALESCE(?, city_id),
          city_name = COALESCE(?, city_name),
          police_station_id = ?,
          police_station_name = ?,
          lifecycle_state = CASE WHEN lifecycle_state IN ('dispatched', 'on_scene', 'resolved', 'closed') THEN lifecycle_state ELSE 'assigned_to_station' END,
          updated_at = ?,
          verification_status = CASE WHEN verification_status IN ('pending_call', 'calling', 'escalated_state') THEN 'assigned_district' ELSE verification_status END
      WHERE id = ?
    `).run(station.districtId, station.cityId || null, station.cityName || null, station.id, station.name, nowTransfer, incidentId);

    const noteSuffix = note && note.trim() ? ` — Directive: "${note.trim()}"` : '';
    this.addTimelineEvent(
      incidentId,
      `Incident & SOS communication transferred to ${station.name} Police Station (${station.id})${noteSuffix}`,
      { verificationStatus: 'assigned_district' }
    );
    this.appendTimelineRecord({
      incidentId,
      districtId: station.districtId,
      cityId: station.cityId || null,
      policeStationId: station.id,
      actorId,
      eventType: 'incident.transferred_station',
      summary: `Transferred operational ownership to ${station.name} PS (${station.id})${noteSuffix}`,
      details: { stationId: station.id, stationName: station.name, cityId: station.cityId || null, note: note?.trim() || null },
      occurredAt: nowTransfer
    });

    const msgId = crypto.randomUUID();
    const ts = Date.now();
    const validSender = db.prepare('SELECT id FROM users WHERE id = ?').get(actorId)
      ? actorId
      : (db.prepare("SELECT id FROM users WHERE role IN ('state_admin','dispatcher') LIMIT 1").get() as { id: string } | undefined)?.id || 'u_disp1';
    const msgBody = `[TRANSFER TO ${station.name.toUpperCase()} PS] Case ${existing.title} (${existing.priority}, Caller: ${existing.reporterId})${note && note.trim() ? `: ${note.trim()}` : ' — Take operational command and respond.'}`;

    db.prepare(`
      INSERT INTO messages (id, sender_id, recipient_id, team_id, district_id, city_id, police_station_id, body, priority, timestamp, is_broadcast)
      VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, 1, ?, 0)
    `).run(msgId, validSender, station.districtId, station.cityId || null, station.id, msgBody, ts);

    const transferMessage = {
      id: msgId,
      senderId: validSender,
      recipientId: null,
      teamId: null,
      districtId: station.districtId,
      cityId: station.cityId || null,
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

    const now = Date.now();
    const stageLabels: Record<typeof stage, string> = {
      accepted: 'Rescue team accepted SOS assignment',
      en_route: 'Rescue team en route to victim coordinates',
      reached: 'Rescue team reached victim coordinates',
      rescued: 'Victim assisted & rescued safely'
    };

    const mappedAssignmentStatus =
      stage === 'accepted'
        ? 'acknowledged'
        : stage === 'en_route'
          ? 'en_route'
          : stage === 'reached'
            ? 'on_scene'
            : 'completed';

    const activeAssignment = db
      .prepare(
        `SELECT id FROM dispatch_assignments
         WHERE incident_id = ? AND assignee_id = ? AND status NOT IN ('completed', 'cancelled')
         ORDER BY assigned_at DESC LIMIT 1`
      )
      .get(incidentId, officerId) as { id: string } | undefined;

    if (activeAssignment) {
      db.prepare(`
        UPDATE dispatch_assignments
        SET status = ?,
            notes = COALESCE(?, notes),
            acknowledged_at = CASE WHEN ? = 'acknowledged' THEN COALESCE(acknowledged_at, ?) ELSE acknowledged_at END,
            en_route_at = CASE WHEN ? = 'en_route' THEN COALESCE(en_route_at, ?) ELSE en_route_at END,
            on_scene_at = CASE WHEN ? = 'on_scene' THEN COALESCE(on_scene_at, ?) ELSE on_scene_at END,
            completed_at = CASE WHEN ? = 'completed' THEN COALESCE(completed_at, ?) ELSE completed_at END,
            updated_at = ?
        WHERE id = ?
      `).run(
        mappedAssignmentStatus,
        notes?.trim() || null,
        mappedAssignmentStatus,
        now,
        mappedAssignmentStatus,
        now,
        mappedAssignmentStatus,
        now,
        mappedAssignmentStatus,
        now,
        now,
        activeAssignment.id
      );
    }

    if (stage === 'rescued') {
      db.prepare(`
        UPDATE incidents
        SET status = 'Resolved',
            lifecycle_state = 'resolved',
            verification_status = 'resolved',
            resolved_at = COALESCE(resolved_at, ?),
            updated_at = ?
        WHERE id = ?
      `).run(now, now, incidentId);
      db.prepare("UPDATE users SET status = 'Available' WHERE id = ?").run(officerId);
    } else {
      const nextLifecycle: IncidentLifecycleState = stage === 'reached' ? 'on_scene' : 'dispatched';
      db.prepare(`
        UPDATE incidents
        SET status = 'Dispatched',
            lifecycle_state = CASE WHEN lifecycle_state IN ('resolved', 'closed') THEN lifecycle_state ELSE ? END,
            verification_status = 'dispatched_rescue',
            updated_at = ?
        WHERE id = ?
      `).run(nextLifecycle, now, incidentId);
      db.prepare("UPDATE users SET status = 'Busy' WHERE id = ?").run(officerId);
    }

    const detail = notes && notes.trim() ? ` — ${notes.trim()}` : '';
    this.addTimelineEvent(incidentId, `${stageLabels[stage]}${detail} (Officer ${officerId})`, {
      verificationStatus: stage === 'rescued' ? 'resolved' : 'dispatched_rescue',
      ...(stage === 'rescued' ? { reason: 'assisted' } : {})
    });
    this.appendTimelineRecord({
      incidentId,
      assignmentId: activeAssignment?.id || null,
      districtId: existing.districtId,
      cityId: existing.cityId || null,
      policeStationId: existing.policeStationId || null,
      actorId: officerId,
      eventType: `rescue.${stage}`,
      summary: `${stageLabels[stage]}${detail}`,
      details: { stage, mappedAssignmentStatus, notes: notes?.trim() || null },
      occurredAt: now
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
    const existing = this.getIncidentById(incidentId);
    if (!existing) return null;

    const now = Date.now();
    const nextVerificationStatus: SosVerificationStatus | null =
      reason === 'false_alarm'
        ? 'safe'
        : status === 'Resolved' || status === 'Closed'
          ? 'resolved'
          : status === 'Dispatched'
            ? 'dispatched_rescue'
            : null;
    const nextLifecycle: IncidentLifecycleState =
      reason === 'false_alarm'
        ? 'accidental_cancelled'
        : status === 'Closed'
          ? 'closed'
          : status === 'Resolved'
            ? 'resolved'
            : status === 'Dispatched'
              ? 'dispatched'
              : 'received';

    db.prepare(`
      UPDATE incidents
      SET status = ?,
          lifecycle_state = ?,
          verification_status = COALESCE(?, verification_status),
          resolved_at = CASE WHEN ? = 'Resolved' THEN COALESCE(resolved_at, ?) ELSE resolved_at END,
          closed_at = CASE WHEN ? = 'Closed' THEN COALESCE(closed_at, ?) ELSE closed_at END,
          updated_at = ?
      WHERE id = ?
    `).run(status, nextLifecycle, nextVerificationStatus, status, now, status, now, now, incidentId);

    const reasonSuffix = reason && reason.trim() ? ` (${reason.trim()})` : '';
    this.addTimelineEvent(
      incidentId,
      `Incident status changed to: ${status}${reasonSuffix} by user ID ${userId}`,
      {
        ...(reason && reason.trim() ? { reason: reason.trim() } : {}),
        ...(nextVerificationStatus ? { verificationStatus: nextVerificationStatus } : {})
      }
    );
    this.appendTimelineRecord({
      incidentId,
      districtId: existing.districtId,
      cityId: existing.cityId || null,
      policeStationId: existing.policeStationId || null,
      actorId: userId,
      eventType: 'incident.status_changed',
      summary: `Incident status changed to ${status}${reasonSuffix}`,
      details: { previousStatus: existing.status, newStatus: status, lifecycleState: nextLifecycle, reason: reason?.trim() || null },
      occurredAt: now
    });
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
        INSERT INTO messages (id, sender_id, recipient_id, team_id, district_id, city_id, police_station_id, body, priority, timestamp, is_broadcast)
        VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, 1, ?, 0)
      `).run(msgId, validSender, districtId, incident.cityId || null, stationId, body, ts);
    } catch (err) {
      console.warn('[IncidentService] Failed to record auto-dispatch briefing:', err);
    }
  }

  static appendTimelineRecord(input: {
    incidentId: string;
    eventId?: string | null;
    assignmentId?: string | null;
    districtId: string;
    cityId?: string | null;
    policeStationId?: string | null;
    actorId?: string | null;
    actorName?: string | null;
    actorRole?: string | null;
    eventType: string;
    summary: string;
    details?: unknown;
    occurredAt?: number;
  }): IncidentTimelineRecord {
    const id = `tl_${crypto.randomUUID()}`;
    const occurredAt = normalizeEpochMs(input.occurredAt);
    const detailsJson =
      input.details === undefined
        ? null
        : typeof input.details === 'string'
          ? input.details
          : JSON.stringify(input.details);

    db.prepare(`
      INSERT INTO incident_timeline (
        id, incident_id, event_id, assignment_id, district_id, city_id, police_station_id,
        actor_id, actor_name, actor_role, event_type, summary, details_json, occurred_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      input.incidentId,
      input.eventId || null,
      input.assignmentId || null,
      input.districtId,
      input.cityId || null,
      input.policeStationId || null,
      input.actorId || null,
      input.actorName || null,
      input.actorRole || null,
      input.eventType,
      input.summary,
      detailsJson,
      occurredAt
    );

    return {
      id,
      incidentId: input.incidentId,
      eventId: input.eventId || null,
      assignmentId: input.assignmentId || null,
      districtId: input.districtId,
      cityId: input.cityId || null,
      policeStationId: input.policeStationId || null,
      actorId: input.actorId || null,
      actorName: input.actorName || null,
      actorRole: input.actorRole || null,
      eventType: input.eventType,
      summary: input.summary,
      detailsJson,
      occurredAt
    };
  }

  static getIncidentTimeline(incidentId: string): IncidentTimelineRecord[] {
    return db
      .prepare(`
        SELECT
          id, incident_id as incidentId, event_id as eventId, assignment_id as assignmentId,
          district_id as districtId, city_id as cityId, police_station_id as policeStationId,
          actor_id as actorId, actor_name as actorName, actor_role as actorRole,
          event_type as eventType, summary, details_json as detailsJson, occurred_at as occurredAt
        FROM incident_timeline
        WHERE incident_id = ?
        ORDER BY occurred_at ASC, rowid ASC
      `)
      .all(incidentId) as IncidentTimelineRecord[];
  }

  static getVerificationsForIncident(incidentId: string): IncidentVerificationRecord[] {
    return db
      .prepare(`
        SELECT
          id, incident_id as incidentId, district_id as districtId, city_id as cityId,
          police_station_id as policeStationId, action,
          previous_confidence as previousConfidence, new_confidence as newConfidence,
          previous_lifecycle_state as previousLifecycleState, new_lifecycle_state as newLifecycleState,
          notes, verified_by as verifiedBy, verified_by_name as verifiedByName,
          verified_by_role as verifiedByRole, created_at as createdAt
        FROM incident_verifications
        WHERE incident_id = ?
        ORDER BY created_at DESC
      `)
      .all(incidentId) as IncidentVerificationRecord[];
  }

  /**
   * Operator acknowledgement confirms receipt by a dispatcher without promoting
   * confidence to 'verified' or lifecycle_state to 'confirmed'.
   */
  static acknowledgeIncident(
    incidentId: string,
    actorId: string,
    actorName?: string | null,
    actorRole?: UserRole | null,
    notes?: string
  ): Incident | null {
    const existing = this.getIncidentById(incidentId);
    if (!existing) return null;

    const now = Date.now();
    const currentState = existing.lifecycleState || 'received';
    const nextState: IncidentLifecycleState =
      currentState === 'received' || currentState === 'unverified' ? 'pending_verification' : currentState;

    db.prepare(`
      UPDATE incidents
      SET operator_acknowledged_at = COALESCE(operator_acknowledged_at, ?),
          operator_acknowledged_by = COALESCE(operator_acknowledged_by, ?),
          delivery_status = 'acknowledged',
          lifecycle_state = ?,
          updated_at = ?
      WHERE id = ?
    `).run(now, actorId, nextState, now, incidentId);

    this.addTimelineEvent(
      incidentId,
      `Incident acknowledged by operator ${actorName || actorId}${notes ? ` (${notes.trim()})` : ''}`
    );
    this.appendTimelineRecord({
      incidentId,
      districtId: existing.districtId,
      cityId: existing.cityId || null,
      policeStationId: existing.policeStationId || null,
      actorId,
      actorName: actorName || null,
      actorRole: actorRole || null,
      eventType: 'incident.acknowledged',
      summary: `Operator ${actorName || actorId} acknowledged delivery (unverified until explicit verification)`,
      details: { notes: notes?.trim() || null, lifecycleState: nextState, confidence: existing.confidence || 'unknown' },
      occurredAt: now
    });
    AuditService.log(actorId, `Acknowledged incident ${incidentId}`, null, existing.districtId);

    const updated = this.getIncidentById(incidentId);
    if (updated) CloudSyncService.enqueue('incident', incidentId, existing.districtId, updated);
    return updated;
  }

  static transitionLifecycleState(
    incidentId: string,
    targetState: IncidentLifecycleState,
    actorId: string,
    options?: {
      actorName?: string | null;
      actorRole?: UserRole | null;
      notes?: string;
      urgency?: IncidentUrgency;
    }
  ): Incident {
    const existing = this.getIncidentById(incidentId);
    if (!existing) {
      throw new IncidentLifecycleError(`Incident ${incidentId} not found`, 404);
    }

    const currentState: IncidentLifecycleState = existing.lifecycleState || 'received';
    if (currentState !== targetState) {
      const allowed = INCIDENT_LIFECYCLE_TRANSITIONS[currentState] || [];
      if (!allowed.includes(targetState)) {
        throw new IncidentLifecycleError(
          `Invalid incident lifecycle transition from '${currentState}' to '${targetState}'`,
          400
        );
      }
    }

    const now = Date.now();
    const nextStatus = mapLifecycleToLegacyStatus(targetState);
    const nextUrgency = options?.urgency || existing.urgency || mapPriorityToUrgency(existing.priority);
    const nextPriority = mapUrgencyToPriority(nextUrgency);

    db.prepare(`
      UPDATE incidents
      SET lifecycle_state = ?,
          status = ?,
          urgency = ?,
          priority = ?,
          resolved_at = CASE WHEN ? = 'resolved' THEN COALESCE(resolved_at, ?) ELSE resolved_at END,
          closed_at = CASE WHEN ? IN ('closed', 'accidental_cancelled', 'unable_to_verify') THEN COALESCE(closed_at, ?) ELSE closed_at END,
          updated_at = ?
      WHERE id = ?
    `).run(targetState, nextStatus, nextUrgency, nextPriority, targetState, now, targetState, now, now, incidentId);

    this.addTimelineEvent(
      incidentId,
      `Lifecycle updated ${currentState} -> ${targetState}${options?.notes ? ` (${options.notes.trim()})` : ''}`
    );
    this.appendTimelineRecord({
      incidentId,
      districtId: existing.districtId,
      cityId: existing.cityId || null,
      policeStationId: existing.policeStationId || null,
      actorId,
      actorName: options?.actorName || null,
      actorRole: options?.actorRole || null,
      eventType: 'incident.lifecycle_changed',
      summary: `Lifecycle state ${currentState} -> ${targetState}${options?.notes ? ` — ${options.notes.trim()}` : ''}`,
      details: { previousState: currentState, newState: targetState, urgency: nextUrgency, notes: options?.notes || null },
      occurredAt: now
    });
    AuditService.log(actorId, `Incident ${incidentId} lifecycle ${currentState} -> ${targetState}`, null, existing.districtId);

    const updated = this.getIncidentById(incidentId)!;
    CloudSyncService.enqueue('incident', incidentId, existing.districtId, updated);
    return updated;
  }

  static recordOperatorVerification(
    incidentId: string,
    input: {
      action: IncidentVerificationAction;
      notes?: string;
      correctedTitle?: string;
      correctedDescription?: string;
      correctedUrgency?: IncidentUrgency;
      correctedLat?: number | null;
      correctedLng?: number | null;
    },
    actorId: string,
    actorName?: string | null,
    actorRole?: UserRole | null
  ): { incident: Incident; verification: IncidentVerificationRecord } {
    const existing = this.getIncidentById(incidentId);
    if (!existing) {
      throw new IncidentLifecycleError(`Incident ${incidentId} not found`, 404);
    }

    const now = Date.now();
    const prevConfidence: IncidentConfidence = existing.confidence || 'unknown';
    const prevState: IncidentLifecycleState = existing.lifecycleState || 'received';
    let newConfidence: IncidentConfidence = prevConfidence;
    let newState: IncidentLifecycleState = prevState;
    let nextStatus = existing.status;
    let nextVerStatus: SosVerificationStatus = existing.verificationStatus || 'pending_call';
    let callIncrement = 0;

    switch (input.action) {
      case 'mark_verified':
        newConfidence = 'verified';
        break;
      case 'mark_confirmed':
        newConfidence = 'verified';
        if (['received', 'unverified', 'pending_verification', 'unable_to_verify'].includes(prevState)) {
          newState = 'confirmed';
        }
        break;
      case 'mark_unable_to_verify':
        newConfidence = 'low';
        newState = 'unable_to_verify';
        nextStatus = 'Closed';
        break;
      case 'mark_accidental_cancelled':
      case 'mark_safe':
        newConfidence = 'verified';
        newState = 'accidental_cancelled';
        nextStatus = 'Closed';
        nextVerStatus = 'safe';
        break;
      case 'call_attempt':
        callIncrement = 1;
        nextVerStatus = 'calling';
        if (prevState === 'received' || prevState === 'unverified') {
          newState = 'pending_verification';
        }
        break;
      case 'manual_correction':
        newConfidence = prevConfidence === 'unknown' ? 'medium' : prevConfidence;
        break;
    }

    const nextTitle = input.correctedTitle?.trim() || existing.title;
    const nextDescription = input.correctedDescription?.trim() || existing.description;
    const nextUrgency = input.correctedUrgency || existing.urgency || mapPriorityToUrgency(existing.priority);
    const nextPriority = mapUrgencyToPriority(nextUrgency);
    const nextLat = typeof input.correctedLat === 'number' ? input.correctedLat : existing.locationLat;
    const nextLng = typeof input.correctedLng === 'number' ? input.correctedLng : existing.locationLng;

    db.prepare(`
      UPDATE incidents
      SET title = ?,
          description = ?,
          urgency = ?,
          priority = ?,
          location_lat = ?,
          location_lng = ?,
          confidence = ?,
          lifecycle_state = ?,
          status = ?,
          verification_status = ?,
          call_attempts = call_attempts + ?,
          closed_at = CASE WHEN ? = 'Closed' THEN COALESCE(closed_at, ?) ELSE closed_at END,
          updated_at = ?
      WHERE id = ?
    `).run(
      nextTitle,
      nextDescription,
      nextUrgency,
      nextPriority,
      nextLat,
      nextLng,
      newConfidence,
      newState,
      nextStatus,
      nextVerStatus,
      callIncrement,
      nextStatus,
      now,
      now,
      incidentId
    );

    const verId = `ver_${crypto.randomUUID()}`;
    db.prepare(`
      INSERT INTO incident_verifications (
        id, incident_id, district_id, city_id, police_station_id, action,
        previous_confidence, new_confidence, previous_lifecycle_state, new_lifecycle_state,
        notes, verified_by, verified_by_name, verified_by_role, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      verId,
      incidentId,
      existing.districtId,
      existing.cityId || null,
      existing.policeStationId || null,
      input.action,
      prevConfidence,
      newConfidence,
      prevState,
      newState,
      input.notes?.trim() || null,
      actorId,
      actorName || null,
      actorRole || null,
      now
    );

    this.addTimelineEvent(
      incidentId,
      `Operator verification [${input.action}] by ${actorName || actorId}${input.notes ? `: ${input.notes.trim()}` : ''}`
    );
    this.appendTimelineRecord({
      incidentId,
      districtId: existing.districtId,
      cityId: existing.cityId || null,
      policeStationId: existing.policeStationId || null,
      actorId,
      actorName: actorName || null,
      actorRole: actorRole || null,
      eventType: `verification.${input.action}`,
      summary: `Operator verification (${input.action}) -> confidence=${newConfidence}, lifecycle=${newState}${input.notes ? ` — ${input.notes.trim()}` : ''}`,
      details: {
        verificationId: verId,
        action: input.action,
        previousConfidence: prevConfidence,
        newConfidence,
        previousLifecycleState: prevState,
        newLifecycleState: newState
      },
      occurredAt: now
    });

    AuditService.log(
      actorId,
      `Verification action ${input.action} on incident ${incidentId} (confidence ${prevConfidence}->${newConfidence})`,
      null,
      existing.districtId
    );

    const updated = this.getIncidentById(incidentId)!;
    const verification = db
      .prepare(`
        SELECT id, incident_id as incidentId, district_id as districtId, city_id as cityId,
               police_station_id as policeStationId, action,
               previous_confidence as previousConfidence, new_confidence as newConfidence,
               previous_lifecycle_state as previousLifecycleState, new_lifecycle_state as newLifecycleState,
               notes, verified_by as verifiedBy, verified_by_name as verifiedByName,
               verified_by_role as verifiedByRole, created_at as createdAt
        FROM incident_verifications WHERE id = ?
      `)
      .get(verId) as IncidentVerificationRecord;

    CloudSyncService.enqueue('verification', verId, existing.districtId, verification);
    CloudSyncService.enqueue('incident', incidentId, existing.districtId, updated);
    return { incident: updated, verification };
  }

  static mergeIncidents(
    sourceIncidentId: string,
    targetIncidentId: string,
    actorId: string,
    actorName?: string | null,
    actorRole?: UserRole | null,
    reason?: string
  ): { source: Incident; target: Incident; reassignedEventsCount: number } {
    if (sourceIncidentId === targetIncidentId) {
      throw new IncidentLifecycleError('Cannot merge an incident into itself', 400);
    }
    const source = this.getIncidentById(sourceIncidentId);
    const target = this.getIncidentById(targetIncidentId);
    if (!source || !target) {
      throw new IncidentLifecycleError('Source or target incident not found', 404);
    }
    if (source.mergedIntoIncidentId) {
      throw new IncidentLifecycleError(
        `Source incident ${source.referenceNumber || source.id} was already merged into ${source.mergedIntoIncidentId}`,
        409
      );
    }
    if (target.mergedIntoIncidentId) {
      throw new IncidentLifecycleError(
        `Target incident ${target.referenceNumber || target.id} was merged into ${target.mergedIntoIncidentId}; merge into the surviving incident instead`,
        409
      );
    }
    if (source.districtId !== target.districtId) {
      throw new IncidentLifecycleError('Cannot merge incidents across different districts', 403);
    }
    if (source.cityId && target.cityId && source.cityId !== target.cityId) {
      throw new IncidentLifecycleError('Cannot merge incidents across different city/campus jurisdictions', 403);
    }

    const now = Date.now();
    const reasonText = reason?.trim() || 'Duplicate reports consolidated by operator';
    let reassignedEventsCount = 0;

    const tx = db.transaction(() => {
      const res = db
        .prepare(`
          UPDATE events
          SET incident_id = ?,
              correlation_status = 'manually_linked',
              correlation_reason = ?
          WHERE incident_id = ?
        `)
        .run(target.id, `Merged from ${source.id}: ${reasonText}`, source.id);
      reassignedEventsCount = res.changes;

      db.prepare(`
        UPDATE incidents
        SET merged_into_incident_id = ?,
            status = 'Closed',
            lifecycle_state = 'closed',
            closed_at = COALESCE(closed_at, ?),
            updated_at = ?
        WHERE id = ?
      `).run(target.id, now, now, source.id);

      db.prepare('UPDATE incidents SET updated_at = ? WHERE id = ?').run(now, target.id);
    });
    tx();

    this.appendTimelineRecord({
      incidentId: source.id,
      districtId: source.districtId,
      cityId: source.cityId || null,
      policeStationId: source.policeStationId || null,
      actorId,
      actorName: actorName || null,
      actorRole: actorRole || null,
      eventType: 'incident.merged_out',
      summary: `Merged into target incident ${target.referenceNumber || target.id}: ${reasonText}`,
      details: { targetIncidentId: target.id, reassignedEventsCount, reason: reasonText },
      occurredAt: now
    });
    this.appendTimelineRecord({
      incidentId: target.id,
      districtId: target.districtId,
      cityId: target.cityId || null,
      policeStationId: target.policeStationId || null,
      actorId,
      actorName: actorName || null,
      actorRole: actorRole || null,
      eventType: 'incident.merged_in',
      summary: `Absorbed source incident ${source.referenceNumber || source.id} (${reassignedEventsCount} events): ${reasonText}`,
      details: { sourceIncidentId: source.id, reassignedEventsCount, reason: reasonText },
      occurredAt: now
    });

    AuditService.log(
      actorId,
      `Merged incident ${source.id} into ${target.id} (${reassignedEventsCount} events moved)`,
      null,
      target.districtId
    );

    const updatedSource = this.getIncidentById(source.id)!;
    const updatedTarget = this.getIncidentById(target.id)!;
    CloudSyncService.enqueue('incident', source.id, source.districtId, updatedSource);
    CloudSyncService.enqueue('incident', target.id, target.districtId, updatedTarget);
    return { source: updatedSource, target: updatedTarget, reassignedEventsCount };
  }

  static splitEventToNewIncident(
    eventId: string,
    actorId: string,
    overrides?: { title?: string; description?: string; urgency?: IncidentUrgency; actorName?: string | null; actorRole?: UserRole | null; reason?: string }
  ): { newIncident: Incident; previousIncidentId: string | null } {
    const eventRow = db
      .prepare(`
        SELECT id, incident_id as incidentId, source_type as sourceType, sender_phone as senderPhone,
               reporter_id as reporterId, district_id as districtId, city_id as cityId, city_name as cityName,
               police_station_id as policeStationId, police_station_name as policeStationName,
               event_type as eventType, title, description, lat, lng,
               location_accuracy as locationAccuracy, location_timestamp as locationTimestamp,
               urgency_hint as urgencyHint, occurred_at as occurredAt
        FROM events WHERE id = ?
      `)
      .get(eventId) as
      | {
          id: string;
          incidentId?: string | null;
          sourceType: EventSourceType;
          senderPhone?: string | null;
          reporterId?: string | null;
          districtId: string;
          cityId?: string | null;
          cityName?: string | null;
          policeStationId?: string | null;
          policeStationName?: string | null;
          eventType: string;
          title?: string | null;
          description?: string | null;
          lat?: number | null;
          lng?: number | null;
          locationAccuracy?: number | null;
          locationTimestamp?: number | null;
          urgencyHint?: IncidentUrgency | null;
          occurredAt: number;
        }
      | undefined;

    if (!eventRow) {
      throw new IncidentLifecycleError(`Event ${eventId} not found`, 404);
    }

    const now = Date.now();
    const previousIncidentId = eventRow.incidentId || null;
    const newIncident = this.createOperationalIncident({
      title: overrides?.title?.trim() || eventRow.title || `Split Incident (${eventRow.eventType})`,
      description:
        overrides?.description?.trim() ||
        eventRow.description ||
        `Split from event ${eventRow.id}${previousIncidentId ? ` (formerly ${previousIncidentId})` : ''}`,
      category: eventRow.eventType,
      sourceClassification: eventRow.sourceType,
      urgency: overrides?.urgency || eventRow.urgencyHint || 'high',
      confidence: 'low',
      lifecycleState: 'pending_verification',
      lat: eventRow.lat ?? null,
      lng: eventRow.lng ?? null,
      locationAccuracy: eventRow.locationAccuracy ?? null,
      locationTimestamp: eventRow.locationTimestamp ?? eventRow.occurredAt,
      reporterId: eventRow.reporterId || eventRow.senderPhone || actorId,
      districtId: eventRow.districtId,
      cityId: eventRow.cityId || null,
      cityName: eventRow.cityName || null,
      policeStationId: eventRow.policeStationId || null,
      policeStationName: eventRow.policeStationName || null,
      timestamp: eventRow.occurredAt,
      actorId
    });

    db.prepare(`
      UPDATE events
      SET incident_id = ?,
          correlation_status = 'split',
          correlation_reason = ?
      WHERE id = ?
    `).run(
      newIncident.id,
      overrides?.reason?.trim() || `Split into standalone incident ${newIncident.referenceNumber || newIncident.id}`,
      eventId
    );

    if (previousIncidentId) {
      this.appendTimelineRecord({
        incidentId: previousIncidentId,
        eventId,
        districtId: eventRow.districtId,
        cityId: eventRow.cityId || null,
        policeStationId: eventRow.policeStationId || null,
        actorId,
        actorName: overrides?.actorName || null,
        actorRole: overrides?.actorRole || null,
        eventType: 'incident.split_out',
        summary: `Event ${eventId} split out into new incident ${newIncident.referenceNumber || newIncident.id}`,
        details: { eventId, newIncidentId: newIncident.id, reason: overrides?.reason || null },
        occurredAt: now
      });
    }

    this.appendTimelineRecord({
      incidentId: newIncident.id,
      eventId,
      districtId: newIncident.districtId,
      cityId: newIncident.cityId || null,
      policeStationId: newIncident.policeStationId || null,
      actorId,
      actorName: overrides?.actorName || null,
      actorRole: overrides?.actorRole || null,
      eventType: 'incident.split_created',
      summary: `Created by splitting event ${eventId}${previousIncidentId ? ` from incident ${previousIncidentId}` : ''}`,
      details: { eventId, previousIncidentId, reason: overrides?.reason || null },
      occurredAt: now
    });

    AuditService.log(
      actorId,
      `Split event ${eventId} into new incident ${newIncident.id} (from ${previousIncidentId || 'unlinked'})`,
      null,
      newIncident.districtId
    );

    return { newIncident, previousIncidentId };
  }

  static getActiveIncidents(districtId?: string, policeStationId?: string, cityId?: string): Incident[] {
    try {
      const conditions: string[] = ["status != 'Closed'", 'merged_into_incident_id IS NULL'];
      const params: any[] = [];
      if (districtId) {
        conditions.push('district_id = ?');
        params.push(districtId);
      }
      if (cityId) {
        conditions.push(
          '(city_id = ? OR police_station_id IN (SELECT id FROM police_stations WHERE city_id = ?))'
        );
        params.push(cityId, cityId);
      }
      if (policeStationId) {
        conditions.push('police_station_id = ?');
        params.push(policeStationId);
      }
      return db.prepare(`
        SELECT ${INCIDENT_SELECT_COLUMNS}
        FROM incidents
        WHERE ${conditions.join(' AND ')}
        ORDER BY priority ASC, timestamp DESC
      `).all(...params) as Incident[];
    } catch (error) {
      console.error('Failed to fetch active incidents:', error);
      return [];
    }
  }

  static getMergedChildIncidents(targetIncidentId: string): Incident[] {
    return db
      .prepare(
        `SELECT ${INCIDENT_SELECT_COLUMNS}
         FROM incidents
         WHERE merged_into_incident_id = ?
         ORDER BY updated_at DESC, timestamp DESC`
      )
      .all(targetIncidentId) as Incident[];
  }

  static queryIncidents(filters: {
    districtId: string;
    cityId?: string | null;
    policeStationId?: string | null;
    view?:
      | 'active'
      | 'awaiting_verification'
      | 'confirmed'
      | 'responding'
      | 'on_scene'
      | 'resolved'
      | 'closed'
      | 'merged'
      | 'all';
    category?: string;
    urgency?: string;
    lifecycleState?: string;
    verification?: string;
    stationFilterId?: string;
    unmappedCityOnly?: boolean;
    assignmentStatus?: string;
    escalationStatus?: string;
    resolutionState?: string;
    search?: string;
    fromTs?: number;
    toTs?: number;
    sort?: 'newest' | 'updated' | 'urgency';
    page?: number;
    pageSize?: number;
    maxExportRows?: number;
  }) {
    const scopeConds: string[] = ['i.district_id = ?'];
    const scopeParams: Array<string | number> = [filters.districtId];
    if (filters.cityId) {
      scopeConds.push(
        '(i.city_id = ? OR i.police_station_id IN (SELECT id FROM police_stations WHERE city_id = ?))'
      );
      scopeParams.push(filters.cityId, filters.cityId);
    }
    if (filters.policeStationId) {
      scopeConds.push('i.police_station_id = ?');
      scopeParams.push(filters.policeStationId);
    }
    if (filters.unmappedCityOnly && !filters.cityId) {
      scopeConds.push('i.city_id IS NULL');
    }

    const scopeWhere = scopeConds.join(' AND ');

    const viewConditions: Record<string, string> = {
      active:
        "i.merged_into_incident_id IS NULL AND COALESCE(i.lifecycle_state, 'received') NOT IN ('resolved', 'closed', 'unable_to_verify', 'accidental_cancelled') AND i.status != 'Closed'",
      awaiting_verification:
        "i.merged_into_incident_id IS NULL AND COALESCE(i.confidence, 'unknown') != 'verified' AND COALESCE(i.lifecycle_state, 'received') NOT IN ('confirmed', 'resolved', 'closed', 'unable_to_verify', 'accidental_cancelled') AND i.status != 'Closed'",
      confirmed:
        "i.merged_into_incident_id IS NULL AND (i.confidence = 'verified' OR i.lifecycle_state = 'confirmed') AND COALESCE(i.lifecycle_state, 'received') NOT IN ('resolved', 'closed', 'unable_to_verify', 'accidental_cancelled')",
      responding:
        "i.merged_into_incident_id IS NULL AND (COALESCE(i.lifecycle_state, 'received') IN ('dispatched', 'assigned_to_station', 'assigned_to_city') OR i.status = 'Dispatched') AND COALESCE(i.lifecycle_state, 'received') NOT IN ('on_scene', 'resolved', 'closed')",
      on_scene:
        "i.merged_into_incident_id IS NULL AND COALESCE(i.lifecycle_state, 'received') = 'on_scene'",
      resolved:
        "i.merged_into_incident_id IS NULL AND (COALESCE(i.lifecycle_state, 'received') = 'resolved' OR i.status = 'Resolved')",
      closed:
        "i.merged_into_incident_id IS NULL AND (COALESCE(i.lifecycle_state, 'received') IN ('closed', 'unable_to_verify', 'accidental_cancelled') OR i.status = 'Closed')",
      merged: 'i.merged_into_incident_id IS NOT NULL'
    };

    const viewCounts: Record<string, number> = {};
    if (!filters.maxExportRows) {
      for (const [k, cond] of Object.entries(viewConditions)) {
        const row = db
          .prepare(`SELECT COUNT(*) as c FROM incidents i WHERE ${scopeWhere} AND (${cond})`)
          .get(...scopeParams) as { c: number };
        viewCounts[k] = row?.c || 0;
      }
    }

    const conditions: string[] = [...scopeConds];
    const params: Array<string | number> = [...scopeParams];

    const selectedView = filters.view || 'active';
    if (selectedView !== 'all' && viewConditions[selectedView]) {
      conditions.push(`(${viewConditions[selectedView]})`);
    }

    if (filters.category && filters.category !== 'all') {
      conditions.push("COALESCE(i.category, 'uncategorized') = ?");
      params.push(filters.category);
    }
    if (filters.urgency && filters.urgency !== 'all') {
      conditions.push('i.urgency = ?');
      params.push(filters.urgency);
    }
    if (filters.lifecycleState && filters.lifecycleState !== 'all') {
      conditions.push('i.lifecycle_state = ?');
      params.push(filters.lifecycleState);
    }
    if (filters.verification === 'verified') {
      conditions.push("(i.confidence = 'verified' OR i.lifecycle_state = 'confirmed')");
    } else if (filters.verification === 'unverified') {
      conditions.push("(COALESCE(i.confidence, 'unknown') != 'verified' AND COALESCE(i.lifecycle_state, 'received') NOT IN ('unable_to_verify', 'accidental_cancelled', 'confirmed'))");
    } else if (filters.verification === 'unable_to_verify') {
      conditions.push("i.lifecycle_state = 'unable_to_verify'");
    } else if (filters.verification === 'accidental_cancelled') {
      conditions.push("i.lifecycle_state = 'accidental_cancelled'");
    }

    if (filters.stationFilterId && filters.stationFilterId !== 'all') {
      if (filters.stationFilterId === 'unresolved') {
        conditions.push('i.police_station_id IS NULL');
      } else {
        conditions.push('i.police_station_id = ?');
        params.push(filters.stationFilterId);
      }
    }

    if (filters.assignmentStatus && filters.assignmentStatus !== 'all') {
      if (filters.assignmentStatus === 'unassigned') {
        conditions.push(
          'NOT EXISTS (SELECT 1 FROM dispatch_assignments da WHERE da.incident_id = i.id)'
        );
      } else if (filters.assignmentStatus === 'has_active') {
        conditions.push(
          "EXISTS (SELECT 1 FROM dispatch_assignments da WHERE da.incident_id = i.id AND da.status NOT IN ('completed', 'cancelled', 'unavailable'))"
        );
      } else {
        conditions.push(
          'EXISTS (SELECT 1 FROM dispatch_assignments da WHERE da.incident_id = i.id AND da.status = ?)'
        );
        params.push(filters.assignmentStatus);
      }
    }

    if (filters.escalationStatus && filters.escalationStatus !== 'all') {
      if (filters.escalationStatus === 'escalated') {
        conditions.push('EXISTS (SELECT 1 FROM incident_escalations ie WHERE ie.incident_id = i.id)');
      } else if (filters.escalationStatus === 'awaiting_ack') {
        conditions.push(
          "EXISTS (SELECT 1 FROM incident_escalations ie WHERE ie.incident_id = i.id AND ie.status IN ('submitted', 'received', 'under_review', 'additional_info_requested') AND ie.acknowledged_at IS NULL)"
        );
      } else if (filters.escalationStatus === 'acknowledged') {
        conditions.push(
          "EXISTS (SELECT 1 FROM incident_escalations ie WHERE ie.incident_id = i.id AND (ie.acknowledged_at IS NOT NULL OR ie.status IN ('acknowledged', 'assistance_approved', 'assistance_provided')))"
        );
      } else if (filters.escalationStatus === 'resolved_closed') {
        conditions.push(
          "EXISTS (SELECT 1 FROM incident_escalations ie WHERE ie.incident_id = i.id AND ie.status IN ('resolved', 'closed'))"
        );
      } else if (filters.escalationStatus === 'not_escalated') {
        conditions.push('NOT EXISTS (SELECT 1 FROM incident_escalations ie WHERE ie.incident_id = i.id)');
      }
    }

    if (filters.resolutionState && filters.resolutionState !== 'all') {
      if (filters.resolutionState === 'resolved_only') {
        conditions.push("(COALESCE(i.lifecycle_state, 'received') = 'resolved' OR i.status = 'Resolved')");
      } else if (filters.resolutionState === 'unresolved_only') {
        conditions.push("COALESCE(i.lifecycle_state, 'received') NOT IN ('resolved', 'closed', 'unable_to_verify', 'accidental_cancelled') AND i.status NOT IN ('Resolved', 'Closed') AND i.merged_into_incident_id IS NULL");
      } else if (filters.resolutionState === 'closed_only') {
        conditions.push("(COALESCE(i.lifecycle_state, 'received') IN ('closed', 'unable_to_verify', 'accidental_cancelled') OR i.status = 'Closed')");
      } else if (filters.resolutionState === 'open_only') {
        conditions.push("COALESCE(i.lifecycle_state, 'received') NOT IN ('closed', 'unable_to_verify', 'accidental_cancelled') AND i.status != 'Closed'");
      }
    }

    if (typeof filters.fromTs === 'number' && Number.isFinite(filters.fromTs)) {
      conditions.push('i.timestamp >= ?');
      params.push(filters.fromTs);
    }
    if (typeof filters.toTs === 'number' && Number.isFinite(filters.toTs)) {
      conditions.push('i.timestamp <= ?');
      params.push(filters.toTs);
    }

    if (filters.search && filters.search.trim()) {
      const q = `%${filters.search.trim().toLowerCase()}%`;
      conditions.push(
        "(LOWER(i.id) LIKE ? OR LOWER(COALESCE(i.reference_number, '')) LIKE ? OR LOWER(i.title) LIKE ? OR LOWER(COALESCE(i.description, '')) LIKE ? OR LOWER(COALESCE(i.category, '')) LIKE ? OR LOWER(COALESCE(i.police_station_name, '')) LIKE ? OR LOWER(COALESCE(i.reporter_id, '')) LIKE ?)"
      );
      params.push(q, q, q, q, q, q, q);
    }

    const whereClause = `WHERE ${conditions.join(' AND ')}`;
    const pageSize = filters.maxExportRows
      ? Math.min(Math.max(filters.maxExportRows, 1), 1000)
      : Math.min(Math.max(filters.pageSize ?? 20, 1), 100);
    const page = filters.maxExportRows ? 1 : Math.max(filters.page ?? 1, 1);
    const offset = (page - 1) * pageSize;

    const orderBy =
      filters.sort === 'updated'
        ? 'COALESCE(i.updated_at, i.timestamp) DESC'
        : filters.sort === 'urgency'
          ? "CASE COALESCE(i.urgency, 'medium') WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END ASC, i.timestamp DESC"
          : 'i.timestamp DESC';

    const countRow = db
      .prepare(`SELECT COUNT(*) as total FROM incidents i ${whereClause}`)
      .get(...params) as { total: number };

    const items = db
      .prepare(
        `SELECT
           i.id,
           COALESCE(i.reference_number, 'INC-' || UPPER(SUBSTR(REPLACE(i.id, '-', ''), 1, 10))) as referenceNumber,
           i.title, i.description, i.category,
           COALESCE(i.source_classification, 'system') as sourceClassification,
           i.priority, i.status,
           COALESCE(i.lifecycle_state, 'received') as lifecycleState,
           COALESCE(i.urgency, CASE i.priority WHEN 'P1' THEN 'critical' WHEN 'P2' THEN 'high' WHEN 'P3' THEN 'medium' ELSE 'low' END) as urgency,
           COALESCE(i.confidence, 'unknown') as confidence,
           COALESCE(i.delivery_status, 'backend_received') as deliveryStatus,
           i.operator_acknowledged_at as operatorAcknowledgedAt,
           i.operator_acknowledged_by as operatorAcknowledgedBy,
           i.location_lat as locationLat, i.location_lng as locationLng,
           i.location_accuracy as locationAccuracy,
           i.location_timestamp as locationTimestamp,
           i.reporter_id as reporterId, i.assignee_id as assigneeId,
           i.district_id as districtId,
           i.city_id as cityId,
           i.city_name as cityName,
           i.police_station_id as policeStationId,
           i.police_station_name as policeStationName,
           i.timestamp,
           COALESCE(i.updated_at, i.timestamp) as updatedAt,
           i.resolved_at as resolvedAt,
           i.closed_at as closedAt,
           i.merged_into_incident_id as mergedIntoIncidentId,
           m.reference_number as mergedIntoReferenceNumber,
           i.timeline,
           COALESCE(i.ping_count, 1) as pingCount,
           COALESCE(i.call_attempts, 0) as callAttempts,
           COALESCE(i.verification_status, 'pending_call') as verificationStatus,
           i.escalated_at as escalatedAt,
           i.assigned_team_id as assignedTeamId,
           (SELECT COUNT(*) FROM events e WHERE e.incident_id = i.id) as linkedEventsCount,
           (SELECT COUNT(*) FROM dispatch_assignments da WHERE da.incident_id = i.id) as assignmentCount,
           (SELECT COUNT(*) FROM dispatch_assignments da WHERE da.incident_id = i.id AND da.status NOT IN ('completed', 'cancelled', 'unavailable')) as activeAssignmentCount,
           (SELECT COUNT(*) FROM dispatch_assignments da WHERE da.incident_id = i.id AND da.status = 'completed') as completedAssignmentCount,
           (SELECT COUNT(*) FROM incident_escalations ie WHERE ie.incident_id = i.id) as escalationCount,
           (SELECT ie.status FROM incident_escalations ie WHERE ie.incident_id = i.id ORDER BY ie.submitted_at DESC LIMIT 1) as latestEscalationStatus,
           (SELECT ie.id FROM incident_escalations ie WHERE ie.incident_id = i.id ORDER BY ie.submitted_at DESC LIMIT 1) as latestEscalationId,
           (SELECT ie.acknowledged_at FROM incident_escalations ie WHERE ie.incident_id = i.id ORDER BY ie.submitted_at DESC LIMIT 1) as latestEscalationAcknowledgedAt
         FROM incidents i
         LEFT JOIN incidents m ON i.merged_into_incident_id = m.id
         ${whereClause}
         ORDER BY ${orderBy}
         LIMIT ? OFFSET ?`
      )
      .all(...params, pageSize, offset);

    return {
      items,
      total: countRow?.total || 0,
      page,
      pageSize,
      viewCounts
    };
  }

  /**
   * Computes non-duplicated, city/jurisdiction-scoped operational overview metrics
   * from real incident, event, assignment, and timeline tables.
   */
  static getCityOperationalOverview(scope: {
    districtId: string;
    cityId?: string | null;
    policeStationId?: string | null;
  }) {
    const incConds: string[] = ['district_id = ?', 'merged_into_incident_id IS NULL'];
    const incParams: Array<string | number> = [scope.districtId];
    if (scope.cityId) {
      incConds.push(
        '(city_id = ? OR police_station_id IN (SELECT id FROM police_stations WHERE city_id = ?))'
      );
      incParams.push(scope.cityId, scope.cityId);
    }
    if (scope.policeStationId) {
      incConds.push('police_station_id = ?');
      incParams.push(scope.policeStationId);
    }

    const allScopedIncidents = db
      .prepare(
        `SELECT ${INCIDENT_SELECT_COLUMNS}
         FROM incidents
         WHERE ${incConds.join(' AND ')}
         ORDER BY timestamp DESC`
      )
      .all(...incParams) as Incident[];

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const startOfTodayMs = startOfToday.getTime();

    const terminalStates = new Set<string>([
      'resolved',
      'closed',
      'unable_to_verify',
      'accidental_cancelled'
    ]);

    const lifecycleCounts: Record<string, number> = {};
    let activeIncidents = 0;
    let newOrUnverified = 0;
    let criticalIncidents = 0;
    let respondingIncidents = 0;
    let awaitingVerification = 0;
    let resolvedToday = 0;
    let resolvedCount = 0;
    let closedCount = 0;

    for (const inc of allScopedIncidents) {
      const lc = inc.lifecycleState || 'received';
      lifecycleCounts[lc] = (lifecycleCounts[lc] || 0) + 1;

      if (lc === 'resolved') resolvedCount += 1;
      if (lc === 'closed') closedCount += 1;

      const isTerminal = terminalStates.has(lc) || inc.status === 'Closed';
      if (!isTerminal) {
        activeIncidents += 1;

        if (lc === 'received' || lc === 'unverified') {
          newOrUnverified += 1;
        }
        if ((inc.urgency || mapPriorityToUrgency(inc.priority)) === 'critical' || inc.priority === 'P1') {
          criticalIncidents += 1;
        }
        if (lc === 'dispatched' || lc === 'on_scene' || inc.status === 'Dispatched') {
          respondingIncidents += 1;
        }
        if (
          (inc.confidence || 'unknown') !== 'verified' &&
          lc !== 'confirmed'
        ) {
          awaitingVerification += 1;
        }
      }

      if (
        (lc === 'resolved' || lc === 'closed' || inc.status === 'Resolved' || inc.status === 'Closed') &&
        lc !== 'unable_to_verify' &&
        lc !== 'accidental_cancelled'
      ) {
        const refTs = inc.resolvedAt || inc.closedAt || inc.updatedAt || inc.timestamp;
        if (refTs >= startOfTodayMs) {
          resolvedToday += 1;
        }
      }
    }

    const urgencyRank: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
    const priorityIncidents = allScopedIncidents
      .filter(inc => !terminalStates.has(inc.lifecycleState || 'received') && inc.status !== 'Closed')
      .sort((a, b) => {
        const ua = urgencyRank[a.urgency || mapPriorityToUrgency(a.priority)] ?? 2;
        const ub = urgencyRank[b.urgency || mapPriorityToUrgency(b.priority)] ?? 2;
        if (ua !== ub) return ua - ub;
        const ea = a.escalatedAt ? 0 : 1;
        const eb = b.escalatedAt ? 0 : 1;
        if (ea !== eb) return ea - eb;
        const va = a.confidence === 'verified' ? 1 : 0;
        const vb = b.confidence === 'verified' ? 1 : 0;
        if (va !== vb) return va - vb;
        return a.timestamp - b.timestamp;
      })
      .slice(0, 12);

    // Scoped dispatch assignments breakdown
    const asnConds: string[] = ['district_id = ?'];
    const asnParams: Array<string | number> = [scope.districtId];
    if (scope.cityId) {
      asnConds.push('(city_id = ? OR police_station_id IN (SELECT id FROM police_stations WHERE city_id = ?))');
      asnParams.push(scope.cityId, scope.cityId);
    }
    if (scope.policeStationId) {
      asnConds.push('police_station_id = ?');
      asnParams.push(scope.policeStationId);
    }

    const assignmentRows = db
      .prepare(`SELECT status, COUNT(*) as count FROM dispatch_assignments WHERE ${asnConds.join(' AND ')} GROUP BY status`)
      .all(...asnParams) as Array<{ status: string; count: number }>;

    const assignmentSummary = {
      pending: 0,
      assigned: 0,
      acknowledged: 0,
      en_route: 0,
      on_scene: 0,
      assistance_provided: 0,
      unable_to_locate: 0,
      completed: 0,
      unavailable: 0,
      cancelled: 0,
      total: 0
    };
    for (const row of assignmentRows) {
      if (row.status in assignmentSummary) {
        (assignmentSummary as any)[row.status] = row.count;
      }
      assignmentSummary.total += row.count;
    }

    // Recent operational timeline scoped cleanly to jurisdiction
    const tlConds: string[] = ['t.district_id = ?'];
    const tlParams: Array<string | number> = [scope.districtId];
    if (scope.cityId) {
      tlConds.push(
        '(t.city_id = ? OR t.police_station_id IN (SELECT id FROM police_stations WHERE city_id = ?) OR i.city_id = ?)'
      );
      tlParams.push(scope.cityId, scope.cityId, scope.cityId);
    }
    if (scope.policeStationId) {
      tlConds.push('t.police_station_id = ?');
      tlParams.push(scope.policeStationId);
    }

    const recentActivity = db
      .prepare(
        `SELECT
           t.id, t.incident_id as incidentId, t.event_id as eventId, t.assignment_id as assignmentId,
           t.event_type as eventType, t.summary, t.actor_id as actorId, t.actor_name as actorName,
           t.actor_role as actorRole, t.occurred_at as occurredAt,
           i.reference_number as incidentReferenceNumber, i.title as incidentTitle
         FROM incident_timeline t
         LEFT JOIN incidents i ON t.incident_id = i.id
         WHERE ${tlConds.join(' AND ')}
         ORDER BY t.occurred_at DESC, t.rowid DESC
         LIMIT 20`
      )
      .all(...tlParams);

    return {
      kpis: {
        activeIncidents,
        newOrUnverified,
        criticalIncidents,
        respondingIncidents,
        awaitingVerification,
        resolvedToday,
        resolvedCount,
        closedCount,
        totalScopedIncidents: allScopedIncidents.length
      },
      lifecycleBreakdown: lifecycleCounts,
      assignmentSummary,
      priorityIncidents,
      recentActivity,
      lastUpdatedAt: Date.now()
    };
  }
}
