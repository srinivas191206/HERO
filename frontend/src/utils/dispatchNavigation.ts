import { DistrictSummary, Incident, PoliceStation, User } from '../types';
import { computeNavigationVector } from './offlineMapUtils';
import { extractReporterPhone, extractSosBreadcrumbs } from './sosTrailUtils';

export interface CredentialEntry {
  id: string;
  badgeNumber: string;
  name: string;
  role: string;
  districtId?: string | null;
  districtName?: string | null;
  districtCode?: string | null;
  policeStationId?: string | null;
  policeStationName?: string | null;
  defaultPin: string;
}

export interface CredentialsDirectoryPayload {
  defaultPin: string;
  districtDispatchers: CredentialEntry[];
  stationCommanders: CredentialEntry[];
  officers: CredentialEntry[];
}

export interface MappedNavigationTarget {
  id: string;
  lat: number;
  lng: number;
  label: string;
  phone?: string | null;
  originLat?: number | null;
  originLng?: number | null;
  originLabel?: string | null;
  distanceLabel?: string;
  etaMinutes?: number;
}

export interface ResolvedIncidentCredentials {
  district: { label: string; badgeNumber: string; pin: string } | null;
  station: { label: string; badgeNumber: string; pin: string } | null;
  officer: { label: string; badgeNumber: string; pin: string; status?: string } | null;
}

/**
 * Resolves the latest GPS destination for an incident and the starting origin
 * (assigned officer GPS -> officer's station GPS -> matched station GPS) so all
 * portals render the identical patrol-to-victim route.
 */
export function buildIncidentNavigationTarget(
  incident: Incident | null | undefined,
  officers: User[] = [],
  stations: PoliceStation[] = [],
  fallbackOrigin?: { lat: number; lng: number; label?: string } | null
): MappedNavigationTarget | null {
  if (!incident) return null;

  const crumbs = extractSosBreadcrumbs(incident);
  const latest = crumbs[crumbs.length - 1];
  const destLat = latest?.lat ?? incident.locationLat;
  const destLng = latest?.lng ?? incident.locationLng;
  if (destLat == null || destLng == null) return null;

  const assignedOfficer = incident.assigneeId
    ? officers.find(o => o.id === incident.assigneeId)
    : undefined;
  const matchedStation = incident.policeStationId
    ? stations.find(s => s.id === incident.policeStationId)
    : assignedOfficer?.policeStationId
      ? stations.find(s => s.id === assignedOfficer.policeStationId)
      : undefined;

  const originLat =
    assignedOfficer?.location?.latitude ??
    fallbackOrigin?.lat ??
    matchedStation?.lat ??
    null;
  const originLng =
    assignedOfficer?.location?.longitude ??
    fallbackOrigin?.lng ??
    matchedStation?.lng ??
    null;

  const originLabel = assignedOfficer
    ? `${assignedOfficer.name} (${assignedOfficer.badgeNumber})`
    : fallbackOrigin?.label ||
      (matchedStation ? `${matchedStation.name} PS` : 'Command Origin');

  const vec =
    originLat != null && originLng != null
      ? computeNavigationVector(originLat, originLng, destLat, destLng)
      : null;

  return {
    id: incident.id,
    lat: destLat,
    lng: destLng,
    label: incident.title,
    phone: extractReporterPhone(incident),
    originLat,
    originLng,
    originLabel,
    distanceLabel: vec?.distanceLabel,
    etaMinutes: vec?.etaMinutes
  };
}

/**
 * Looks up exact login badgeNumber & default PIN for an incident's matched District,
 * Police Station, and assigned Patrol Officer from `/api/credentials/directory`.
 */
export function resolveIncidentCredentials(
  incident: Incident,
  directory: CredentialsDirectoryPayload | null | undefined,
  districts: DistrictSummary[] = [],
  officers: User[] = []
): ResolvedIncidentCredentials {
  const pin = directory?.defaultPin || 'police';

  const distEntry = directory?.districtDispatchers?.find(
    d => d.districtId === incident.districtId
  );
  const distMeta = districts.find(d => d.id === incident.districtId);
  const district = distEntry
    ? {
        label: distEntry.districtName || distMeta?.name || incident.districtId || 'District',
        badgeNumber: distEntry.badgeNumber,
        pin: distEntry.defaultPin || pin
      }
    : distMeta
      ? {
          label: distMeta.name,
          badgeNumber: `dist_${distMeta.code.toLowerCase()}`,
          pin
        }
      : null;

  const stEntry = incident.policeStationId
    ? directory?.stationCommanders?.find(
        s => s.policeStationId === incident.policeStationId
      )
    : undefined;
  const station = stEntry
    ? {
        label: stEntry.policeStationName || incident.policeStationName || incident.policeStationId || 'Police Station',
        badgeNumber: stEntry.badgeNumber,
        pin: stEntry.defaultPin || pin
      }
    : incident.policeStationId
      ? {
          label: incident.policeStationName || incident.policeStationId,
          badgeNumber:
            incident.policeStationId === 'ps_kkd_aditya_hackathon'
              ? 'sho_aditya'
              : `sho_${incident.policeStationId.replace(/^ps_/, '')}`,
          pin
        }
      : null;

  const offObj = incident.assigneeId
    ? officers.find(o => o.id === incident.assigneeId)
    : undefined;
  const offEntry = incident.assigneeId
    ? directory?.officers?.find(o => o.id === incident.assigneeId)
    : undefined;

  const officer = offEntry
    ? {
        label: offEntry.name,
        badgeNumber: offEntry.badgeNumber,
        pin: offEntry.defaultPin || pin,
        status: offObj?.status
      }
    : offObj
      ? {
          label: offObj.name,
          badgeNumber: offObj.badgeNumber,
          pin,
          status: offObj.status
        }
      : null;

  return { district, station, officer };
}
