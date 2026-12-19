import type { Statement } from 'better-sqlite3';
import db from '../../config/db';
import { AuditService } from '../audit/AuditService';
import crypto from 'crypto';

interface HeartbeatPacket {
  userId: string;
  battery: number;
  status: string; // Current status reported by client
  networkQuality: string;
  location?: {
    lat: number;
    lng: number;
    heading?: number;
    speed?: number;
    accuracy?: number;
  };
}

interface LastGpsEntry {
  lat: number;
  lng: number;
  timestamp: number;
}

const GPS_LOG_MIN_INTERVAL_MS = 10_000;
const GPS_LOG_MIN_DISTANCE_METERS = 15;

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export class HeartbeatService {
  private static lastGpsByOfficer = new Map<string, LastGpsEntry>();
  private static stmts: {
    getUser: Statement<any[]>;
    getActiveMission: Statement<any[]>;
    updateUser: Statement<any[]>;
    insertGps: Statement<any[]>;
    getTimedOut: Statement<any[]>;
    markLost: Statement<any[]>;
  } | null = null;

  private static getStmts() {
    if (!this.stmts) {
      this.stmts = {
        getUser: db.prepare('SELECT status, name FROM users WHERE id = ?'),
        getActiveMission: db.prepare(
          `SELECT status FROM dispatch_assignments
           WHERE assignee_type = 'officer' AND assignee_id = ?
             AND status IN ('pending', 'assigned', 'acknowledged', 'en_route', 'on_scene', 'assistance_provided')
           LIMIT 1`
        ),
        updateUser: db.prepare(`
          UPDATE users
          SET last_heartbeat = ?, battery = ?, status = ?
          WHERE id = ?
        `),
        insertGps: db.prepare(`
          INSERT INTO gps_logs (id, officer_id, latitude, longitude, heading, speed, battery, accuracy, network_quality, timestamp)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `),
        getTimedOut: db.prepare(`
          SELECT id, name, status, district_id as districtId, last_heartbeat as lastHeartbeat
          FROM users
          WHERE role = 'officer' 
            AND status NOT IN ('Offline', 'Lost Connection')
            AND (last_heartbeat IS NULL OR (? - last_heartbeat) > ?)
        `),
        markLost: db.prepare(`
          UPDATE users
          SET status = 'Lost Connection'
          WHERE id = ?
        `)
      };
    }
    return this.stmts;
  }

  static recordHeartbeat(packet: HeartbeatPacket): void {
    try {
      const now = Date.now();
      const s = this.getStmts();
      
      // Get current status to see if transitioning out of 'Lost Connection' or 'Offline'
      const user = s.getUser.get(packet.userId) as { status: string; name: string } | undefined;
      
      if (!user) return;

      // Preserve server-derived assignment states ('Assigned' / 'Busy' / 'Emergency') if periodic heartbeat
      // only echoes default 'Available'/'Patrolling', and clear Offline/Lost Connection on reconnect.
      let nextStatus = packet.status || user.status || 'Available';
      if (user.status === 'Lost Connection' || user.status === 'Offline') {
        const activeMission = s.getActiveMission.get(packet.userId) as { status: string } | undefined;
        if (activeMission) {
          nextStatus = ['en_route', 'on_scene', 'assistance_provided'].includes(activeMission.status) ? 'Busy' : 'Assigned';
        } else {
          nextStatus = packet.status && !['Offline', 'Lost Connection'].includes(packet.status) ? packet.status : 'Available';
        }
        AuditService.log(packet.userId, `Reconnected: Heartbeat restored for ${user.name}`);
      } else if (
        (user.status === 'Assigned' || user.status === 'Busy' || user.status === 'Emergency') &&
        (nextStatus === 'Available' || nextStatus === 'Patrolling')
      ) {
        nextStatus = user.status;
      }

      s.updateUser.run(now, packet.battery, nextStatus, packet.userId);

      // Only log authentic coordinates when lat/lng are finite numbers, throttled to reduce SQLite WAL churn
      if (
        packet.location &&
        typeof packet.location.lat === 'number' &&
        Number.isFinite(packet.location.lat) &&
        typeof packet.location.lng === 'number' &&
        Number.isFinite(packet.location.lng)
      ) {
        const { lat, lng, heading, speed, accuracy } = packet.location;
        const prev = this.lastGpsByOfficer.get(packet.userId);
        const shouldPersist =
          !prev ||
          now - prev.timestamp >= GPS_LOG_MIN_INTERVAL_MS ||
          haversineMeters(prev.lat, prev.lng, lat, lng) >= GPS_LOG_MIN_DISTANCE_METERS;

        if (shouldPersist) {
          const gpsId = crypto.randomUUID();
          s.insertGps.run(
            gpsId,
            packet.userId,
            lat,
            lng,
            heading ?? null,
            speed ?? null,
            packet.battery,
            typeof accuracy === 'number' && Number.isFinite(accuracy) ? accuracy : null,
            packet.networkQuality,
            now
          );
          this.lastGpsByOfficer.set(packet.userId, { lat, lng, timestamp: now });
        }
      }
    } catch (error) {
      console.error('Failed to record heartbeat:', error);
    }
  }

  static checkTimeouts(): Array<{ id: string; name: string; status: string; districtId: string }> {
    try {
      const now = Date.now();
      const timeoutThreshold = 30000; // 30 seconds
      const s = this.getStmts();

      const activeOfficers = s.getTimedOut.all(now, timeoutThreshold) as Array<{ id: string; name: string; status: string; districtId: string; lastHeartbeat: number | null }>;

      const updatedOfficers: Array<{ id: string; name: string; status: string; districtId: string }> = [];

      for (const officer of activeOfficers) {
        s.markLost.run(officer.id);
        this.lastGpsByOfficer.delete(officer.id);
        AuditService.log(
          officer.id, 
          `Status changed to Lost Connection: No heartbeat received for ${Math.round((now - (officer.lastHeartbeat ?? 0)) / 1000)} seconds`,
          null,
          officer.districtId
        );
        updatedOfficers.push({
          id: officer.id,
          name: officer.name,
          status: 'Lost Connection',
          districtId: officer.districtId
        });
      }

      return updatedOfficers;
    } catch (error) {
      console.error('Failed to sweep heartbeat timeouts:', error);
      return [];
    }
  }
}
