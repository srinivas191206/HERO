import { Incident, IncidentTimelineEntry, SosVerificationStatus } from '../types';

export interface SosBreadcrumbPoint {
  lat: number;
  lng: number;
  timestamp: number;
  event: string;
}

export function parseIncidentTimeline(timeline: Incident['timeline']): IncidentTimelineEntry[] {
  if (Array.isArray(timeline)) {
    return timeline;
  }
  if (typeof timeline === 'string' && timeline.trim()) {
    try {
      const parsed = JSON.parse(timeline);
      return Array.isArray(parsed) ? (parsed as IncidentTimelineEntry[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function extractSosBreadcrumbs(incident: Incident): SosBreadcrumbPoint[] {
  const entries = parseIncidentTimeline(incident.timeline);
  const points: SosBreadcrumbPoint[] = [];

  for (const entry of entries) {
    if (
      typeof entry.lat === 'number' &&
      typeof entry.lng === 'number' &&
      Number.isFinite(entry.lat) &&
      Number.isFinite(entry.lng) &&
      (Math.abs(entry.lat) >= 0.0001 || Math.abs(entry.lng) >= 0.0001)
    ) {
      points.push({
        lat: entry.lat,
        lng: entry.lng,
        timestamp: typeof entry.timestamp === 'number' ? entry.timestamp : incident.timestamp,
        event: entry.event || 'Location Ping'
      });
    }
  }

  if (
    points.length === 0 &&
    incident.locationLat != null &&
    incident.locationLng != null &&
    Number.isFinite(incident.locationLat) &&
    Number.isFinite(incident.locationLng) &&
    (Math.abs(incident.locationLat) >= 0.0001 || Math.abs(incident.locationLng) >= 0.0001)
  ) {
    points.push({
      lat: incident.locationLat,
      lng: incident.locationLng,
      timestamp: incident.timestamp,
      event: 'Initial Coordinates'
    });
  }

  return points.sort((a, b) => a.timestamp - b.timestamp);
}

export function extractReporterPhone(incident: Incident): string | null {
  const candidates: Array<string | undefined> = [incident.reporterId];
  const entries = parseIncidentTimeline(incident.timeline);
  for (const e of entries) {
    if (e.userPhone) candidates.push(e.userPhone);
  }

  for (const raw of candidates) {
    if (!raw) continue;
    const cleaned = raw.replace(/[^\d+]/g, '');
    const digitsOnly = cleaned.replace(/\D/g, '');
    if (digitsOnly.length >= 7) {
      return cleaned.startsWith('+') ? cleaned : digitsOnly;
    }
  }

  const descMatch = incident.description?.match(/(\+?\d[\d\s-]{7,15}\d)/);
  if (descMatch) {
    return descMatch[1].replace(/[^\d+]/g, '');
  }
  return null;
}

export function isSafeWalkSosIncident(incident: Incident): boolean {
  if (incident.priority !== 'P1') return false;
  if (/safewalk|citizen emergency sos/i.test(`${incident.title} ${incident.description}`)) {
    return true;
  }
  if (extractReporterPhone(incident) !== null) return true;
  return extractSosBreadcrumbs(incident).length > 1;
}

export function hasCitizenStopSignal(incident: Incident): boolean {
  const entries = parseIncidentTimeline(incident.timeline);
  return entries.some(
    e => Boolean(e.isStopSignal) || /HERO-STOP|Citizen Stop SOS/i.test(e.event || '')
  );
}

export interface DerivedSosVerificationState {
  pingCount: number;
  callAttempts: number;
  verificationStatus: SosVerificationStatus;
  escalatedAt: number | null;
}

export function deriveSosVerificationState(incident: Incident): DerivedSosVerificationState {
  const entries = parseIncidentTimeline(incident.timeline);
  let pingCount = typeof incident.pingCount === 'number' && incident.pingCount > 0 ? incident.pingCount : 0;
  let callAttempts = typeof incident.callAttempts === 'number' ? incident.callAttempts : 0;
  let verificationStatus: SosVerificationStatus | undefined = incident.verificationStatus;
  let escalatedAt: number | null = incident.escalatedAt ?? null;

  let timelinePings = 0;
  for (const e of entries) {
    if (typeof e.pingCount === 'number' && e.pingCount > pingCount) pingCount = e.pingCount;
    if (typeof e.callAttempts === 'number' && e.callAttempts > callAttempts) callAttempts = e.callAttempts;
    if (e.verificationStatus && !incident.verificationStatus) verificationStatus = e.verificationStatus;
    if (typeof e.escalatedAt === 'number') escalatedAt = e.escalatedAt;
    if (!e.isStopSignal && (e.lat != null || /SafeWalk SOS Triggered|Location Ping/i.test(e.event || ''))) {
      timelinePings += 1;
    }
  }

  if (pingCount === 0) pingCount = Math.max(1, timelinePings);

  if (!verificationStatus) {
    if (incident.status === 'Closed') verificationStatus = 'safe';
    else if (incident.status === 'Resolved') verificationStatus = 'resolved';
    else if (incident.status === 'Dispatched' || incident.assigneeId) verificationStatus = 'dispatched_rescue';
    else if (pingCount >= 3 && !hasCitizenStopSignal(incident)) verificationStatus = 'escalated_state';
    else if (hasCitizenStopSignal(incident)) verificationStatus = 'safe';
    else verificationStatus = 'pending_call';
  }

  return { pingCount, callAttempts, verificationStatus, escalatedAt };
}
