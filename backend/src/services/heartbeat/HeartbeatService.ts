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

export class HeartbeatService {
  static recordHeartbeat(packet: HeartbeatPacket): void {
    try {
      const now = Date.now();
      
      // Get current status to see if transitioning out of 'Lost Connection' or 'Offline'
      const user = db.prepare('SELECT status, name FROM users WHERE id = ?').get(packet.userId) as { status: string; name: string } | undefined;
      
      if (!user) return;

      // Preserve server-derived assignment states ('Assigned' / 'Busy' / 'Emergency') if periodic heartbeat
      // only echoes default 'Available'/'Patrolling', and clear Offline/Lost Connection on reconnect.
      let nextStatus = packet.status || user.status || 'Available';
      if (user.status === 'Lost Connection' || user.status === 'Offline') {
        const activeMission = db
          .prepare(
            `SELECT status FROM dispatch_assignments
             WHERE assignee_type = 'officer' AND assignee_id = ?
               AND status IN ('pending', 'assigned', 'acknowledged', 'en_route', 'on_scene', 'assistance_provided')
             LIMIT 1`
          )
          .get(packet.userId) as { status: string } | undefined;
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

      const update = db.prepare(`
        UPDATE users
        SET last_heartbeat = ?, battery = ?, status = ?
        WHERE id = ?
      `);
      update.run(now, packet.battery, nextStatus, packet.userId);

      // Only log authentic coordinates when lat/lng are finite numbers
      if (
        packet.location &&
        typeof packet.location.lat === 'number' &&
        Number.isFinite(packet.location.lat) &&
        typeof packet.location.lng === 'number' &&
        Number.isFinite(packet.location.lng)
      ) {
        const { lat, lng, heading, speed, accuracy } = packet.location;
        const gpsId = crypto.randomUUID();
        const insertGps = db.prepare(`
          INSERT INTO gps_logs (id, officer_id, latitude, longitude, heading, speed, battery, accuracy, network_quality, timestamp)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        insertGps.run(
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
      }
    } catch (error) {
      console.error('Failed to record heartbeat:', error);
    }
  }

  static checkTimeouts(): Array<{ id: string; name: string; status: string; districtId: string }> {
    try {
      const now = Date.now();
      const timeoutThreshold = 30000; // 30 seconds

      const activeOfficers = db.prepare(`
        SELECT id, name, status, district_id as districtId, last_heartbeat as lastHeartbeat
        FROM users
        WHERE role = 'officer' 
          AND status NOT IN ('Offline', 'Lost Connection')
          AND (last_heartbeat IS NULL OR (? - last_heartbeat) > ?)
      `).all(now, timeoutThreshold) as Array<{ id: string; name: string; status: string; districtId: string; lastHeartbeat: number | null }>;

      const updatedOfficers: Array<{ id: string; name: string; status: string; districtId: string }> = [];

      const updateStatus = db.prepare(`
        UPDATE users
        SET status = 'Lost Connection'
        WHERE id = ?
      `);

      for (const officer of activeOfficers) {
        updateStatus.run(officer.id);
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
