import crypto from 'crypto';
import db, { getActiveDistrictId } from '../../config/db';
import {
  DeliveryStatus,
  EventRecord,
  EventSourceType,
  Incident,
  IncidentConfidence,
  IncidentUrgency
} from '../../types';
import { AuditService } from '../audit/AuditService';
import { StationDirectoryService } from '../station/StationDirectoryService';
import { CloudSyncService } from '../sync/CloudSyncService';
import { IncidentService } from './IncidentService';

export interface IngestEventInput {
  id?: string;
  idempotencyKey?: string;
  sourceType?: EventSourceType;
  sourceEventId?: string;
  senderDeviceId?: string;
  senderPhone?: string;
  reporterId?: string;
  incidentId?: string;
  districtId?: string;
  cityId?: string | null;
  policeStationId?: string | null;
  eventType: string;
  title?: string;
  description?: string;
  lat?: number | null;
  lng?: number | null;
  locationAccuracy?: number | null;
  locationTimestamp?: number | null;
  urgencyHint?: IncidentUrgency | null;
  confidenceHint?: IncidentConfidence | null;
  deliveryStatus?: DeliveryStatus;
  payload?: unknown;
  occurredAt?: number;
  autoCreateIncident?: boolean;
  actorId?: string | null;
}

export interface IngestEventResult {
  event: EventRecord;
  incident: Incident | null;
  createdEvent: boolean;
  createdIncident: boolean;
  deduplicated: boolean;
}

const EVENT_SELECT_COLUMNS = `
  id,
  idempotency_key as idempotencyKey,
  source_type as sourceType,
  source_event_id as sourceEventId,
  sender_device_id as senderDeviceId,
  sender_phone as senderPhone,
  reporter_id as reporterId,
  incident_id as incidentId,
  district_id as districtId,
  city_id as cityId,
  city_name as cityName,
  police_station_id as policeStationId,
  police_station_name as policeStationName,
  event_type as eventType,
  title,
  description,
  lat,
  lng,
  location_accuracy as locationAccuracy,
  location_timestamp as locationTimestamp,
  urgency_hint as urgencyHint,
  confidence_hint as confidenceHint,
  delivery_status as deliveryStatus,
  delivery_attempts as deliveryAttempts,
  correlation_status as correlationStatus,
  correlation_reason as correlationReason,
  payload_json as payloadJson,
  occurred_at as occurredAt,
  received_at as receivedAt,
  acknowledged_at as acknowledgedAt,
  created_by as createdBy
`;

const RELAY_SESSION_WINDOW_MS = 4 * 60 * 60 * 1000;

function normalizeMs(ts?: number | null): number {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return Date.now();
  return ts < 1e11 ? Math.round(ts * 1000) : Math.round(ts);
}

function phoneTail10(phone?: string | null): string {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
}

function isUsableCoordinate(lat: number | null | undefined, lng: number | null | undefined): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    !(Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function resolvePriorityFromUrgency(urgency?: IncidentUrgency | null): 'P1' | 'P2' | 'P3' | 'P4' {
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

export class EventService {
  static getEventById(eventId: string): EventRecord | null {
    const row = db
      .prepare(`SELECT ${EVENT_SELECT_COLUMNS} FROM events WHERE id = ?`)
      .get(eventId) as EventRecord | undefined;
    return row || null;
  }

  static listEvents(filters?: {
    districtId?: string;
    cityId?: string;
    policeStationId?: string;
    incidentId?: string;
    unresolvedOnly?: boolean;
    limit?: number;
  }): EventRecord[] {
    const conditions: string[] = [];
    const params: Array<string | number> = [];

    if (filters?.districtId) {
      conditions.push('district_id = ?');
      params.push(filters.districtId);
    }
    if (filters?.cityId) {
      conditions.push(
        '(city_id = ? OR police_station_id IN (SELECT id FROM police_stations WHERE city_id = ?))'
      );
      params.push(filters.cityId, filters.cityId);
    }
    if (filters?.policeStationId) {
      conditions.push('police_station_id = ?');
      params.push(filters.policeStationId);
    }
    if (filters?.incidentId) {
      conditions.push('incident_id = ?');
      params.push(filters.incidentId);
    }
    if (filters?.unresolvedOnly) {
      conditions.push('(incident_id IS NULL OR correlation_status = \'unlinked\')');
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(Math.max(filters?.limit ?? 100, 1), 500);

    return db
      .prepare(
        `SELECT ${EVENT_SELECT_COLUMNS} FROM events ${whereClause} ORDER BY received_at DESC, occurred_at DESC LIMIT ?`
      )
      .all(...params, limit) as EventRecord[];
  }

  static ingestEvent(input: IngestEventInput): IngestEventResult {
    const now = Date.now();
    const occurredAt = normalizeMs(input.occurredAt);
    const idempotencyKey =
      typeof input.idempotencyKey === 'string' && input.idempotencyKey.trim()
        ? input.idempotencyKey.trim()
        : null;

    if (idempotencyKey) {
      const existingEvent = db
        .prepare(`SELECT ${EVENT_SELECT_COLUMNS} FROM events WHERE idempotency_key = ?`)
        .get(idempotencyKey) as EventRecord | undefined;
      if (existingEvent) {
        const nextAttempts = (existingEvent.deliveryAttempts || 1) + 1;
        db.prepare('UPDATE events SET delivery_attempts = ? WHERE id = ?').run(nextAttempts, existingEvent.id);
        const updatedEvent = this.getEventById(existingEvent.id)!;
        const linkedIncident = updatedEvent.incidentId
          ? IncidentService.getIncidentById(updatedEvent.incidentId)
          : null;
        return {
          event: updatedEvent,
          incident: linkedIncident,
          createdEvent: false,
          createdIncident: false,
          deduplicated: true
        };
      }
    }

    const lat = isUsableCoordinate(input.lat, input.lng) ? (input.lat as number) : null;
    const lng = isUsableCoordinate(input.lat, input.lng) ? (input.lng as number) : null;

    const matchedStation = isUsableCoordinate(lat, lng)
      ? StationDirectoryService.matchStationByCoords(lat, lng, input.districtId)
      : null;

    let resolvedDistrictId =
      input.districtId || matchedStation?.districtId || getActiveDistrictId();
    let resolvedStationId = input.policeStationId || matchedStation?.stationId || null;
    let resolvedStationName = matchedStation?.stationName || null;
    let resolvedCityId = input.cityId !== undefined ? input.cityId : matchedStation?.cityId || null;
    let resolvedCityName = matchedStation?.cityName || null;

    if (resolvedStationId && (!resolvedStationName || !resolvedCityId)) {
      const station = StationDirectoryService.getStationById(resolvedStationId);
      if (station) {
        resolvedDistrictId = station.districtId;
        resolvedStationName = station.name;
        resolvedCityId = resolvedCityId ?? station.cityId ?? null;
        resolvedCityName = resolvedCityName ?? station.cityName ?? null;
      }
    }
    if (resolvedCityId && !resolvedCityName) {
      resolvedCityName = StationDirectoryService.getCityById(resolvedCityId)?.name || null;
    }

    const sourceType: EventSourceType = input.sourceType || 'system';
    const senderPhone = input.senderPhone?.trim() || null;
    const reporterId = input.reporterId?.trim() || senderPhone || input.actorId || 'system';
    const sourceEventId = input.sourceEventId?.trim() || null;
    const eventId = input.id?.trim() || `evt_${crypto.randomUUID()}`;
    const deliveryStatus: DeliveryStatus = input.deliveryStatus || 'backend_received';
    const urgencyHint: IncidentUrgency = input.urgencyHint || (input.eventType.toLowerCase().includes('sos') ? 'critical' : 'medium');
    // Confidence never starts as 'verified' automatically from telemetry, pings, or heuristics
    const safeConfidenceHint: IncidentConfidence =
      input.confidenceHint && input.confidenceHint !== 'verified' ? input.confidenceHint : 'unknown';

    let targetIncident: Incident | null = null;
    let createdIncident = false;
    let correlationStatus: EventRecord['correlationStatus'] = 'unlinked';
    let correlationReason: string | null = null;

    if (input.incidentId) {
      const explicitTarget = IncidentService.getIncidentById(input.incidentId);
      if (explicitTarget) {
        targetIncident = explicitTarget;
        correlationStatus = 'manually_linked';
        correlationReason = `Explicitly targeted incident ${explicitTarget.id}`;
      }
    }

    // Correlation only links when source_event_id matches an active unresolved session OR
    // an SMS/relay follow-up matches an open session for the same phone within the window.
    // Distinct explicit sourceEventIds from the same phone must remain separate incidents.
    if (!targetIncident && sourceEventId) {
      const sameSourceIncident = IncidentService.getIncidentById(sourceEventId);
      if (
        sameSourceIncident &&
        sameSourceIncident.status !== 'Closed' &&
        sameSourceIncident.status !== 'Resolved' &&
        sameSourceIncident.lifecycleState !== 'accidental_cancelled' &&
        sameSourceIncident.lifecycleState !== 'unable_to_verify'
      ) {
        targetIncident = sameSourceIncident;
        correlationStatus = 'auto_correlated';
        correlationReason = `Exact active sourceEventId (${sourceEventId}) match`;
      }
    }

    const tail = phoneTail10(senderPhone);
    const isRelaySource =
      sourceType === 'sms_gateway' ||
      sourceType === 'lora_mesh' ||
      (sourceEventId !== null &&
        (sourceEventId.startsWith('notif-') ||
          sourceEventId.startsWith('sms-') ||
          sourceEventId.startsWith('phone-')));

    if (!targetIncident && isRelaySource && tail.length >= 7) {
      const candidates = db
        .prepare(
          `SELECT id, reporter_id as reporterId, status, lifecycle_state as lifecycleState,
                  verification_status as verificationStatus, timestamp
           FROM incidents
           WHERE status IN ('Open', 'Dispatched')
             AND merged_into_incident_id IS NULL
             AND timestamp >= ?
           ORDER BY timestamp DESC
           LIMIT 50`
        )
        .all(now - RELAY_SESSION_WINDOW_MS) as Array<{
        id: string;
        reporterId: string;
        status: string;
        lifecycleState?: string;
        verificationStatus?: string;
        timestamp: number;
      }>;

      const match = candidates.find(
        cand =>
          phoneTail10(cand.reporterId) === tail &&
          cand.verificationStatus !== 'safe' &&
          cand.lifecycleState !== 'accidental_cancelled' &&
          cand.lifecycleState !== 'unable_to_verify'
      );

      if (match) {
        targetIncident = IncidentService.getIncidentById(match.id);
        correlationStatus = 'auto_correlated';
        correlationReason = `Active relay follow-up matched active incident ${match.id} for phone tail ${tail}`;
      }
    }

    const shouldCreateIncident = !targetIncident && input.autoCreateIncident !== false;
    if (shouldCreateIncident) {
      const newIncidentId =
        sourceEventId && !IncidentService.getIncidentById(sourceEventId)
          ? sourceEventId
          : `inc_${crypto.randomUUID()}`;
      const priority = resolvePriorityFromUrgency(urgencyHint);
      const created = IncidentService.createOperationalIncident({
        id: newIncidentId,
        title: input.title?.trim() || `${input.eventType.toUpperCase()} Report${senderPhone ? ` (${senderPhone})` : ''}`,
        description: input.description?.trim() || `Ingested via ${sourceType} (${input.eventType})`,
        category: input.eventType,
        sourceClassification: sourceType,
        priority,
        urgency: urgencyHint,
        confidence: safeConfidenceHint,
        deliveryStatus,
        lifecycleState: 'received',
        lat,
        lng,
        locationAccuracy: input.locationAccuracy ?? null,
        locationTimestamp: input.locationTimestamp ?? occurredAt,
        reporterId,
        districtId: resolvedDistrictId,
        cityId: resolvedCityId,
        cityName: resolvedCityName,
        policeStationId: resolvedStationId,
        policeStationName: resolvedStationName,
        timestamp: occurredAt,
        actorId: input.actorId || null
      });
      targetIncident = created;
      createdIncident = true;
      correlationStatus = 'standalone_incident';
      correlationReason = sourceEventId
        ? `Created distinct incident for sourceEventId ${sourceEventId}`
        : 'Created standalone incident from incoming event';
    } else if (targetIncident) {
      resolvedDistrictId = targetIncident.districtId;
      resolvedCityId = targetIncident.cityId ?? resolvedCityId;
      resolvedCityName = targetIncident.cityName ?? resolvedCityName;
      resolvedStationId = targetIncident.policeStationId ?? resolvedStationId;
      resolvedStationName = targetIncident.policeStationName ?? resolvedStationName;
    }

    const payloadJson =
      input.payload === undefined
        ? null
        : typeof input.payload === 'string'
          ? input.payload
          : JSON.stringify(input.payload);

    db.prepare(`
      INSERT INTO events (
        id, idempotency_key, source_type, source_event_id, sender_device_id, sender_phone,
        reporter_id, incident_id, district_id, city_id, city_name, police_station_id, police_station_name,
        event_type, title, description, lat, lng, location_accuracy, location_timestamp,
        urgency_hint, confidence_hint, delivery_status, delivery_attempts,
        correlation_status, correlation_reason, payload_json, occurred_at, received_at,
        acknowledged_at, created_by
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      eventId,
      idempotencyKey,
      sourceType,
      sourceEventId,
      input.senderDeviceId || null,
      senderPhone,
      reporterId,
      targetIncident?.id || null,
      resolvedDistrictId,
      resolvedCityId,
      resolvedCityName,
      resolvedStationId,
      resolvedStationName,
      input.eventType,
      input.title || null,
      input.description || null,
      lat,
      lng,
      input.locationAccuracy ?? null,
      input.locationTimestamp ? normalizeMs(input.locationTimestamp) : null,
      urgencyHint,
      safeConfidenceHint,
      deliveryStatus,
      correlationStatus,
      correlationReason,
      payloadJson,
      occurredAt,
      now,
      deliveryStatus === 'acknowledged' ? now : null,
      input.actorId || null
    );

    const savedEvent = this.getEventById(eventId)!;

    if (targetIncident) {
      IncidentService.appendTimelineRecord({
        incidentId: targetIncident.id,
        eventId: savedEvent.id,
        districtId: resolvedDistrictId,
        cityId: resolvedCityId,
        policeStationId: resolvedStationId,
        actorId: input.actorId || reporterId,
        actorName: senderPhone || reporterId,
        actorRole: sourceType,
        eventType: createdIncident ? 'event.ingested_new_incident' : 'event.correlated',
        summary: createdIncident
          ? `Event ${savedEvent.id} (${sourceType}/${input.eventType}) opened incident ${targetIncident.referenceNumber || targetIncident.id}`
          : `Event ${savedEvent.id} (${sourceType}/${input.eventType}) linked (${correlationReason || correlationStatus})`,
        details: {
          eventId: savedEvent.id,
          sourceType,
          deliveryStatus,
          correlationStatus,
          lat,
          lng
        },
        occurredAt
      });
    }

    AuditService.log(
      input.actorId || null,
      `Event ${savedEvent.id} (${sourceType}/${input.eventType}) received; correlation=${correlationStatus}; incident=${targetIncident?.id || 'unlinked'}`,
      null,
      resolvedDistrictId
    );
    CloudSyncService.enqueue('event', savedEvent.id, resolvedDistrictId, savedEvent);

    return {
      event: savedEvent,
      incident: targetIncident ? IncidentService.getIncidentById(targetIncident.id) : null,
      createdEvent: true,
      createdIncident,
      deduplicated: false
    };
  }

  static recordDeliveryAttempt(
    eventId: string,
    deliveryStatus: DeliveryStatus,
    actorId?: string | null
  ): EventRecord | null {
    const existing = this.getEventById(eventId);
    if (!existing) return null;

    const now = Date.now();
    const acknowledgedAt =
      deliveryStatus === 'acknowledged' ? existing.acknowledgedAt || now : existing.acknowledgedAt || null;

    db.prepare(`
      UPDATE events
      SET delivery_status = ?,
          delivery_attempts = delivery_attempts + 1,
          acknowledged_at = COALESCE(?, acknowledged_at)
      WHERE id = ?
    `).run(deliveryStatus, acknowledgedAt, eventId);

    if (existing.incidentId) {
      db.prepare('UPDATE incidents SET delivery_status = ?, updated_at = ? WHERE id = ?').run(
        deliveryStatus,
        now,
        existing.incidentId
      );
      IncidentService.appendTimelineRecord({
        incidentId: existing.incidentId,
        eventId,
        districtId: existing.districtId,
        cityId: existing.cityId || null,
        policeStationId: existing.policeStationId || null,
        actorId: actorId || null,
        eventType: 'event.delivery_updated',
        summary: `Event ${eventId} delivery status updated to ${deliveryStatus}`,
        details: { deliveryStatus, deliveryAttempts: existing.deliveryAttempts + 1 },
        occurredAt: now
      });
    }

    const updated = this.getEventById(eventId);
    if (updated) {
      if (actorId) {
        AuditService.log(
          actorId,
          `Event ${eventId} delivery status updated to ${deliveryStatus}`,
          null,
          updated.districtId
        );
      }
      CloudSyncService.enqueue('event', eventId, updated.districtId, updated);
    }
    return updated;
  }

  static queryEvents(filters?: {
    districtId?: string;
    cityId?: string;
    policeStationId?: string;
    incidentId?: string;
    unresolvedOnly?: boolean;
    linked?: 'linked' | 'unlinked' | 'all';
    hasLocation?: 'with' | 'without' | 'all';
    sourceType?: string;
    urgency?: string;
    deliveryStatus?: string;
    ackState?: 'acknowledged' | 'unacknowledged' | 'all';
    verificationState?: 'awaiting' | 'verified' | 'unable_to_verify' | 'cancelled' | 'all';
    search?: string;
    fromTs?: number;
    toTs?: number;
    sort?: 'newest' | 'oldest' | 'urgency';
    page?: number;
    pageSize?: number;
  }): {
    items: Array<
      EventRecord & {
        incidentReferenceNumber?: string | null;
        incidentTitle?: string | null;
        incidentLifecycleState?: string | null;
        incidentUrgency?: string | null;
        incidentConfidence?: string | null;
        incidentVerificationStatus?: string | null;
        operatorAcknowledgedAt?: number | null;
        operatorAcknowledgedBy?: string | null;
        incidentStatus?: string | null;
      }
    >;
    total: number;
    page: number;
    pageSize: number;
  } {
    const conditions: string[] = [];
    const params: Array<string | number> = [];

    if (filters?.districtId) {
      conditions.push('e.district_id = ?');
      params.push(filters.districtId);
    }
    if (filters?.cityId) {
      conditions.push(
        '(e.city_id = ? OR e.police_station_id IN (SELECT id FROM police_stations WHERE city_id = ?))'
      );
      params.push(filters.cityId, filters.cityId);
    }
    if (filters?.policeStationId) {
      conditions.push('e.police_station_id = ?');
      params.push(filters.policeStationId);
    }
    if (filters?.incidentId) {
      conditions.push('e.incident_id = ?');
      params.push(filters.incidentId);
    }
    if (filters?.unresolvedOnly || filters?.linked === 'unlinked') {
      conditions.push("e.incident_id IS NULL");
    } else if (filters?.linked === 'linked') {
      conditions.push("e.incident_id IS NOT NULL");
    }
    if (filters?.hasLocation === 'with') {
      conditions.push('e.lat IS NOT NULL AND e.lng IS NOT NULL');
    } else if (filters?.hasLocation === 'without') {
      conditions.push('(e.lat IS NULL OR e.lng IS NULL)');
    }
    if (filters?.sourceType && filters.sourceType !== 'all') {
      conditions.push('e.source_type = ?');
      params.push(filters.sourceType);
    }
    if (filters?.urgency && filters.urgency !== 'all') {
      conditions.push('COALESCE(i.urgency, e.urgency_hint) = ?');
      params.push(filters.urgency);
    }
    if (filters?.deliveryStatus && filters.deliveryStatus !== 'all') {
      conditions.push('e.delivery_status = ?');
      params.push(filters.deliveryStatus);
    }
    if (filters?.ackState === 'acknowledged') {
      conditions.push('(i.operator_acknowledged_at IS NOT NULL OR e.acknowledged_at IS NOT NULL OR e.delivery_status = \'acknowledged\')');
    } else if (filters?.ackState === 'unacknowledged') {
      conditions.push('(i.operator_acknowledged_at IS NULL AND e.acknowledged_at IS NULL AND e.delivery_status != \'acknowledged\')');
    }
    if (filters?.verificationState === 'awaiting') {
      conditions.push("(i.id IS NULL OR (COALESCE(i.confidence, 'unknown') IN ('unknown', 'low', 'medium') AND COALESCE(i.lifecycle_state, 'received') NOT IN ('unable_to_verify', 'accidental_cancelled', 'confirmed', 'closed')))");
    } else if (filters?.verificationState === 'verified') {
      conditions.push("(i.confidence = 'verified' OR i.lifecycle_state = 'confirmed')");
    } else if (filters?.verificationState === 'unable_to_verify') {
      conditions.push("i.lifecycle_state = 'unable_to_verify'");
    } else if (filters?.verificationState === 'cancelled') {
      conditions.push("i.lifecycle_state = 'accidental_cancelled'");
    }
    if (typeof filters?.fromTs === 'number' && Number.isFinite(filters.fromTs)) {
      conditions.push('e.received_at >= ?');
      params.push(filters.fromTs);
    }
    if (typeof filters?.toTs === 'number' && Number.isFinite(filters.toTs)) {
      conditions.push('e.received_at <= ?');
      params.push(filters.toTs);
    }
    if (filters?.search && filters.search.trim()) {
      const q = `%${filters.search.trim().toLowerCase()}%`;
      conditions.push(
        "(LOWER(e.id) LIKE ? OR LOWER(COALESCE(e.source_event_id, '')) LIKE ? OR LOWER(COALESCE(e.sender_phone, '')) LIKE ? OR LOWER(COALESCE(e.reporter_id, '')) LIKE ? OR LOWER(COALESCE(e.title, '')) LIKE ? OR LOWER(COALESCE(e.description, '')) LIKE ? OR LOWER(COALESCE(i.reference_number, '')) LIKE ? OR LOWER(COALESCE(i.id, '')) LIKE ?)"
      );
      params.push(q, q, q, q, q, q, q, q);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const pageSize = Math.min(Math.max(filters?.pageSize ?? 25, 1), 100);
    const page = Math.max(filters?.page ?? 1, 1);
    const offset = (page - 1) * pageSize;

    const orderBy =
      filters?.sort === 'oldest'
        ? 'e.received_at ASC, e.occurred_at ASC'
        : filters?.sort === 'urgency'
          ? `CASE COALESCE(i.urgency, e.urgency_hint, 'medium') WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END ASC, e.received_at DESC`
          : 'e.received_at DESC, e.occurred_at DESC';

    const countRow = db
      .prepare(
        `SELECT COUNT(*) as total
         FROM events e
         LEFT JOIN incidents i ON e.incident_id = i.id
         ${whereClause}`
      )
      .get(...params) as { total: number };

    const items = db
      .prepare(
        `SELECT
           e.id,
           e.idempotency_key as idempotencyKey,
           e.source_type as sourceType,
           e.source_event_id as sourceEventId,
           e.sender_device_id as senderDeviceId,
           e.sender_phone as senderPhone,
           e.reporter_id as reporterId,
           e.incident_id as incidentId,
           e.district_id as districtId,
           e.city_id as cityId,
           e.city_name as cityName,
           e.police_station_id as policeStationId,
           e.police_station_name as policeStationName,
           e.event_type as eventType,
           e.title,
           e.description,
           e.lat,
           e.lng,
           e.location_accuracy as locationAccuracy,
           e.location_timestamp as locationTimestamp,
           e.urgency_hint as urgencyHint,
           e.confidence_hint as confidenceHint,
           e.delivery_status as deliveryStatus,
           e.delivery_attempts as deliveryAttempts,
           e.correlation_status as correlationStatus,
           e.correlation_reason as correlationReason,
           e.payload_json as payloadJson,
           e.occurred_at as occurredAt,
           e.received_at as receivedAt,
           e.acknowledged_at as acknowledgedAt,
           e.created_by as createdBy,
           i.reference_number as incidentReferenceNumber,
           i.title as incidentTitle,
           i.lifecycle_state as incidentLifecycleState,
           i.urgency as incidentUrgency,
           i.confidence as incidentConfidence,
           i.verification_status as incidentVerificationStatus,
           i.operator_acknowledged_at as operatorAcknowledgedAt,
           i.operator_acknowledged_by as operatorAcknowledgedBy,
           i.status as incidentStatus
         FROM events e
         LEFT JOIN incidents i ON e.incident_id = i.id
         ${whereClause}
         ORDER BY ${orderBy}
         LIMIT ? OFFSET ?`
      )
      .all(...params, pageSize, offset) as Array<
      EventRecord & {
        incidentReferenceNumber?: string | null;
        incidentTitle?: string | null;
        incidentLifecycleState?: string | null;
        incidentUrgency?: string | null;
        incidentConfidence?: string | null;
        incidentVerificationStatus?: string | null;
        operatorAcknowledgedAt?: number | null;
        operatorAcknowledgedBy?: string | null;
        incidentStatus?: string | null;
      }
    >;

    return {
      items,
      total: countRow?.total || 0,
      page,
      pageSize
    };
  }

  static linkEventToIncident(
    eventId: string,
    targetIncidentId: string,
    actorId: string,
    actorName?: string | null,
    actorRole?: string | null,
    reason?: string
  ): EventRecord | null {
    const event = this.getEventById(eventId);
    const incident = IncidentService.getIncidentById(targetIncidentId);
    if (!event || !incident) return null;

    const now = Date.now();
    const reasonText = reason?.trim() || `Manually linked to incident ${incident.referenceNumber || incident.id}`;

    db.prepare(`
      UPDATE events
      SET incident_id = ?,
          district_id = ?,
          city_id = COALESCE(?, city_id),
          city_name = COALESCE(?, city_name),
          police_station_id = COALESCE(?, police_station_id),
          police_station_name = COALESCE(?, police_station_name),
          correlation_status = 'manually_linked',
          correlation_reason = ?
      WHERE id = ?
    `).run(
      incident.id,
      incident.districtId,
      incident.cityId || null,
      incident.cityName || null,
      incident.policeStationId || null,
      incident.policeStationName || null,
      reasonText,
      eventId
    );

    IncidentService.appendTimelineRecord({
      incidentId: incident.id,
      eventId,
      districtId: incident.districtId,
      cityId: incident.cityId || null,
      policeStationId: incident.policeStationId || null,
      actorId,
      actorName: actorName || null,
      actorRole: actorRole || null,
      eventType: 'event.manually_linked',
      summary: `Event ${eventId} manually linked to incident by ${actorName || actorId}${reason ? `: ${reason}` : ''}`,
      details: { eventId, previousIncidentId: event.incidentId || null, reason: reasonText },
      occurredAt: now
    });

    AuditService.log(actorId, `Manually linked event ${eventId} to incident ${incident.id}`, null, incident.districtId);
    const updated = this.getEventById(eventId);
    if (updated) CloudSyncService.enqueue('event', eventId, incident.districtId, updated);
    return updated;
  }

  static unlinkEventFromIncident(
    eventId: string,
    actorId: string,
    actorName?: string | null,
    actorRole?: string | null,
    reason?: string
  ): EventRecord | null {
    const event = this.getEventById(eventId);
    if (!event) return null;

    const now = Date.now();
    const previousIncidentId = event.incidentId;
    const reasonText = reason?.trim() || 'Manually unlinked from incident';

    db.prepare(`
      UPDATE events
      SET incident_id = NULL,
          correlation_status = 'unlinked',
          correlation_reason = ?
      WHERE id = ?
    `).run(reasonText, eventId);

    if (previousIncidentId) {
      IncidentService.appendTimelineRecord({
        incidentId: previousIncidentId,
        eventId,
        districtId: event.districtId,
        cityId: event.cityId || null,
        policeStationId: event.policeStationId || null,
        actorId,
        actorName: actorName || null,
        actorRole: actorRole || null,
        eventType: 'event.unlinked',
        summary: `Event ${eventId} unlinked from incident by ${actorName || actorId}${reason ? `: ${reason}` : ''}`,
        details: { eventId, previousIncidentId, reason: reasonText },
        occurredAt: now
      });
    }

    AuditService.log(
      actorId,
      `Unlinked event ${eventId} from incident ${previousIncidentId || 'none'}`,
      null,
      event.districtId
    );
    const updated = this.getEventById(eventId);
    if (updated) CloudSyncService.enqueue('event', eventId, event.districtId, updated);
    return updated;
  }
}
