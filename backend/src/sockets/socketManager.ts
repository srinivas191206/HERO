import { Server as HttpServer } from 'http';
import { Server, Socket } from 'socket.io';
import crypto from 'crypto';
import db from '../config/db';
import { HeartbeatService } from '../services/heartbeat/HeartbeatService';
import { IncidentService } from '../services/incident/IncidentService';
import { AuditService } from '../services/audit/AuditService';
import { CloudSyncService } from '../services/sync/CloudSyncService';
import { AuthTokenPayload, resolveAuthoritativeUser, verifyJwtToken } from '../middleware/authMiddleware';
import { canAccessIncident, isCityRole } from '../auth/permissions';
import { UserRole } from '../types';

interface ActiveSocketConnection {
  userId: string;
  role: UserRole;
  teamId: string | null;
  districtId: string;
  cityId: string | null;
  policeStationId: string | null;
}

export class SocketManager {
  private io: Server;
  private connections: Map<string, ActiveSocketConnection> = new Map();
  private userSockets: Map<string, string> = new Map();
  private heartbeatInterval: NodeJS.Timeout | null = null;

  constructor(server: HttpServer) {
    // SEC-03: Socket.IO CORS uses same allowlist as the HTTP server (env var or local/LAN defaults)
    const allowedOrigins: string[] = process.env.HERO_ALLOWED_ORIGINS
      ? process.env.HERO_ALLOWED_ORIGINS.split(',').map(o => o.trim()).filter(Boolean)
      : [
          'http://localhost:3000',
          'http://localhost:3005',
          'http://127.0.0.1:3005',
          'http://localhost:5001',
          'capacitor://localhost',
          'http://localhost',
          'https://localhost'
        ];

    this.io = new Server(server, {
      cors: {
        origin: (origin, callback) => {
          if (!origin) return callback(null, true);
          if (allowedOrigins.includes(origin)) return callback(null, true);
          if (/^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(origin)) {
            return callback(null, true);
          }
          if (/^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin)) {
            return callback(null, true);
          }
          callback(new Error(`CORS: socket origin '${origin}' is not permitted.`));
        },
        methods: ['GET', 'POST']
      }
    });

    // Enforce JWT authentication & authoritative DB scope hydration on every Socket.IO connection
    this.io.use((socket, next) => {
      const token =
        (socket.handshake.auth?.token as string | undefined) ||
        (typeof socket.handshake.headers?.authorization === 'string'
          ? socket.handshake.headers.authorization.replace(/^Bearer\s+/i, '')
          : undefined);

      if (!token) {
        return next(new Error('Unauthorized: Socket JWT token missing.'));
      }

      try {
        const decoded = verifyJwtToken(token);
        const resolved = resolveAuthoritativeUser(decoded);
        if (!resolved.user) {
          return next(new Error(resolved.errorMessage || 'Forbidden: Invalid user scope.'));
        }
        socket.data.user = resolved.user;
        next();
      } catch {
        return next(new Error('Forbidden: Invalid or expired socket token.'));
      }
    });

    this.initHandlers();
    this.startHeartbeatSweep();
  }

  public getIO(): Server {
    return this.io;
  }

  public stop(): void {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
    this.io.close();
  }

  public districtGlobalRoom(districtId: string): string {
    return `district:${districtId}:global`;
  }

  public districtDispatchersRoom(districtId: string): string {
    return `district:${districtId}:dispatchers`;
  }

  public districtTeamRoom(districtId: string, teamId: string): string {
    return `district:${districtId}:team:${teamId}`;
  }

  public cityRoom(cityId: string): string {
    return `city:${cityId}`;
  }

  public stationRoom(policeStationId: string): string {
    return `station:${policeStationId}`;
  }

  public userRoom(userId: string): string {
    return `user:${userId}`;
  }

  private emitScopedEvent(
    eventName: string,
    payload: any,
    scope: { districtId: string; cityId?: string | null; policeStationId?: string | null; teamId?: string | null; includeDistrictGlobal?: boolean }
  ): void {
    const rooms: string[] = ['state_admins', this.districtDispatchersRoom(scope.districtId)];
    if (scope.includeDistrictGlobal) {
      rooms.push(this.districtGlobalRoom(scope.districtId));
    }
    if (scope.cityId) {
      rooms.push(this.cityRoom(scope.cityId));
    }
    if (scope.policeStationId) {
      rooms.push(this.stationRoom(scope.policeStationId));
    }
    if (scope.teamId) {
      rooms.push(this.districtTeamRoom(scope.districtId, scope.teamId));
    }
    this.io.to(rooms).emit(eventName, payload);
  }

  private initHandlers() {
    this.io.on('connection', (socket: Socket) => {
      const authUser = socket.data.user as AuthTokenPayload;
      const { id: userId, role, teamId } = authUser;
      let districtId = authUser.districtId;
      let cityId = authUser.cityId || null;
      let policeStationId = authUser.policeStationId || null;

      console.log(
        `Authenticated socket connected: ${socket.id} (${userId}, ${role}, district=${districtId}${cityId ? `, city=${cityId}` : ''}${policeStationId ? `, station=${policeStationId}` : ''})`
      );

      // Register authenticated connection & strictly derive room membership from trusted server context
      const registerConnection = () => {
        this.connections.set(socket.id, { userId, role, teamId, districtId, cityId, policeStationId });
        this.userSockets.set(userId, socket.id);

        db.prepare("UPDATE users SET status = 'Available' WHERE id = ?").run(userId);

        // Personal user room for direct alerts/missions
        socket.join(this.userRoom(userId));

        if (role === 'state_admin') {
          socket.join('state_admins');
          socket.join(this.districtGlobalRoom(districtId));
          socket.join(this.districtDispatchersRoom(districtId));
          if (cityId) socket.join(this.cityRoom(cityId));
          if (policeStationId) socket.join(this.stationRoom(policeStationId));
        } else if (role === 'dispatcher') {
          socket.join(this.districtGlobalRoom(districtId));
          socket.join(this.districtDispatchersRoom(districtId));
          if (cityId) socket.join(this.cityRoom(cityId));
          if (policeStationId) socket.join(this.stationRoom(policeStationId));
        } else if (isCityRole(role)) {
          // City users strictly join only their authorized City room (never district:dispatchers or district:global)
          if (cityId) socket.join(this.cityRoom(cityId));
          if (policeStationId) socket.join(this.stationRoom(policeStationId));
        } else if (role === 'station_commander') {
          // Station Commanders strictly join their own station room (never district:dispatchers)
          if (policeStationId) socket.join(this.stationRoom(policeStationId));
        } else {
          // Field Officers join their assigned team/station/city rooms plus district radio room for officer-to-officer PTT
          socket.join(this.districtGlobalRoom(districtId));
          if (cityId) socket.join(this.cityRoom(cityId));
          if (teamId) socket.join(this.districtTeamRoom(districtId, teamId));
          if (policeStationId) socket.join(this.stationRoom(policeStationId));
        }

        AuditService.log(userId, `Socket connection established (Socket ID: ${socket.id})`, null, districtId);

        const statusPayload = {
          userId,
          districtId,
          cityId,
          policeStationId,
          status: 'Available',
          lastHeartbeat: Date.now()
        };
        this.emitScopedEvent('officer:status_change', statusPayload, {
          districtId,
          cityId,
          policeStationId,
          teamId
        });
      };

      registerConnection();

      socket.on('register', () => {
        // Re-join rooms safely using verified server identity (never trust client-supplied rooms/roles)
        registerConnection();
      });

      // ONLY State Admin can switch active district room (District Dispatchers are locked to their assigned district)
      socket.on('dispatcher:switch_district', (data: { districtId?: string }) => {
        if (role !== 'state_admin') {
          socket.emit('auth:error', { error: 'Forbidden: Only state_admin may switch district socket rooms.' });
          return;
        }
        const nextDistrict = data?.districtId?.trim();
        if (!nextDistrict || nextDistrict === districtId) return;

        const distExists = db.prepare('SELECT id FROM districts WHERE id = ?').get(nextDistrict);
        if (!distExists) return;

        socket.leave(this.districtGlobalRoom(districtId));
        socket.leave(this.districtDispatchersRoom(districtId));
        if (cityId) socket.leave(this.cityRoom(cityId));
        if (policeStationId) socket.leave(this.stationRoom(policeStationId));

        districtId = nextDistrict;
        cityId = null;
        policeStationId = null;
        this.connections.set(socket.id, { userId, role, teamId, districtId, cityId, policeStationId });
        socket.join(this.districtGlobalRoom(districtId));
        socket.join(this.districtDispatchersRoom(districtId));
      });

      // Allow State Admin or District Dispatcher (within their own district) to subscribe to a valid City room
      socket.on('dispatcher:switch_city', (data: { cityId?: string }) => {
        if (role !== 'state_admin' && role !== 'dispatcher') {
          socket.emit('auth:error', { error: 'Forbidden: Unauthorized to switch city socket subscription.' });
          return;
        }
        const nextCity = data?.cityId?.trim() || null;
        if (nextCity) {
          const cityRow = db.prepare('SELECT id, district_id as districtId FROM cities WHERE id = ?').get(nextCity) as
            | { id: string; districtId: string }
            | undefined;
          if (!cityRow || (role !== 'state_admin' && cityRow.districtId !== districtId)) {
            socket.emit('auth:error', { error: 'Forbidden: City does not belong to your district.' });
            return;
          }
        }
        if (cityId) socket.leave(this.cityRoom(cityId));
        cityId = nextCity;
        this.connections.set(socket.id, { userId, role, teamId, districtId, cityId, policeStationId });
        if (cityId) socket.join(this.cityRoom(cityId));
      });

      // Allow State Admin, District Dispatcher, or City users to inspect a station room strictly within their authorised scope
      socket.on('dispatcher:switch_station', (data: { policeStationId?: string }) => {
        if (role !== 'state_admin' && role !== 'dispatcher' && !isCityRole(role)) {
          socket.emit('auth:error', { error: 'Forbidden: Cannot switch station subscription.' });
          return;
        }
        const nextSt = data?.policeStationId?.trim() || null;
        if (nextSt) {
          const stRow = db
            .prepare('SELECT id, district_id as districtId, city_id as cityId FROM police_stations WHERE id = ?')
            .get(nextSt) as { id: string; districtId: string; cityId?: string | null } | undefined;
          if (!stRow) return;
          if (role !== 'state_admin' && stRow.districtId !== districtId) {
            socket.emit('auth:error', { error: 'Forbidden: Station belongs to another district.' });
            return;
          }
          if (isCityRole(role) && stRow.cityId !== authUser.cityId) {
            socket.emit('auth:error', { error: 'Forbidden: Station belongs to another jurisdiction.' });
            return;
          }
        }
        if (policeStationId) socket.leave(this.stationRoom(policeStationId));
        policeStationId = nextSt;
        this.connections.set(socket.id, { userId, role, teamId, districtId, cityId, policeStationId });
        if (policeStationId) socket.join(this.stationRoom(policeStationId));
      });

      // Handle heartbeat packet -> routes telemetry to authorised State, District Dispatcher, City & Station rooms
      socket.on('heartbeat', (packet: {
        battery: number;
        status: string;
        networkQuality: string;
        location?: {
          lat: number;
          lng: number;
          heading?: number;
          speed?: number;
          accuracy?: number;
        } | null;
      }) => {
        const hasValidLoc = Boolean(
          packet?.location &&
          typeof packet.location.lat === 'number' &&
          Number.isFinite(packet.location.lat) &&
          typeof packet.location.lng === 'number' &&
          Number.isFinite(packet.location.lng)
        );
        const safeLocation = hasValidLoc ? packet.location! : undefined;

        HeartbeatService.recordHeartbeat({
          userId,
          battery: packet?.battery ?? 100,
          status: packet?.status || 'Available',
          networkQuality: packet?.networkQuality || 'Local LAN',
          location: safeLocation
        });

        const now = Date.now();
        const telemetryPayload = {
          userId,
          districtId,
          cityId,
          policeStationId,
          battery: packet?.battery ?? 100,
          status: packet?.status || 'Available',
          networkQuality: packet?.networkQuality || 'Local LAN',
          location: safeLocation || null,
          accuracy: safeLocation?.accuracy ?? null,
          lastTelemetryAt: safeLocation ? now : null,
          locationStatus: safeLocation ? 'live' : 'unavailable',
          lastHeartbeat: now
        };
        this.emitScopedEvent('officer:telemetry', telemetryPayload, {
          districtId,
          cityId,
          policeStationId
        });
      });

      // Handle SOS trigger (Priority 1) with scoped hierarchy delivery
      socket.on('sos:trigger', (data: { id?: string; lat: number | null; lng: number | null }) => {
        try {
          const incident = IncidentService.triggerSOS(userId, data.lat ?? null, data.lng ?? null, districtId);
          const incCityId = incident.cityId || cityId;
          const incStationId = incident.policeStationId || policeStationId;

          const sosPayload = {
            incident,
            officerId: userId,
            districtId,
            cityId: incCityId,
            policeStationId: incStationId,
            status: 'Emergency'
          };
          this.emitScopedEvent('sos:broadcast', sosPayload, {
            districtId,
            cityId: incCityId,
            policeStationId: incStationId,
            teamId,
            includeDistrictGlobal: true
          });

          const statusPayload = {
            userId,
            districtId,
            cityId: incCityId,
            policeStationId: incStationId,
            status: 'Emergency',
            lastHeartbeat: Date.now()
          };
          this.emitScopedEvent('officer:status_change', statusPayload, {
            districtId,
            cityId: incCityId,
            policeStationId: incStationId,
            teamId
          });

          socket.emit('sos:ack', {
            id: data.id || incident.id,
            incidentId: incident.id,
            status: 'delivered',
            timestamp: Date.now()
          });
        } catch (error) {
          console.error('Failed to trigger SOS socket handler:', error);
          socket.emit('sos:ack', { id: data.id, status: 'failed', error: 'SOS processing failed' });
        }
      });

      // Handle Messages (Private / Team / Station / City / Broadcast) with sender scope validation
      socket.on('message:send', (msg: {
        id: string;
        recipientId: string | null;
        teamId: string | null;
        cityId?: string | null;
        policeStationId?: string | null;
        body: string;
        priority: number;
        isBroadcast: boolean;
      }) => {
        const timestamp = Date.now();
        try {
          let resolvedRecipientId = msg.recipientId;
          if (resolvedRecipientId === 'hq') {
            const disp = db.prepare("SELECT id FROM users WHERE role = 'dispatcher' AND district_id = ? LIMIT 1").get(districtId) as
              | { id: string }
              | undefined;
            resolvedRecipientId = disp?.id || null;
          } else if (resolvedRecipientId) {
            const recUser = db
              .prepare('SELECT id, district_id as districtId, city_id as cityId FROM users WHERE id = ?')
              .get(resolvedRecipientId) as { id: string; districtId: string; cityId?: string | null } | undefined;
            if (!recUser || (role !== 'state_admin' && recUser.districtId !== districtId)) {
              socket.emit('message:ack', { id: msg.id, status: 'failed', error: 'Forbidden: Cross-district recipient' });
              return;
            }
          }

          let targetStationId = msg.policeStationId ?? policeStationId ?? null;
          let targetCityId = msg.cityId ?? cityId ?? null;

          if (targetStationId) {
            const st = db
              .prepare('SELECT id, district_id as districtId, city_id as cityId FROM police_stations WHERE id = ?')
              .get(targetStationId) as { id: string; districtId: string; cityId?: string | null } | undefined;
            if (!st || (role !== 'state_admin' && st.districtId !== districtId)) {
              socket.emit('message:ack', { id: msg.id, status: 'failed', error: 'Forbidden: Station outside district scope' });
              return;
            }
            if (isCityRole(role) && st.cityId !== authUser.cityId) {
              socket.emit('message:ack', { id: msg.id, status: 'failed', error: 'Forbidden: Station outside city scope' });
              return;
            }
            if (role === 'station_commander' && st.id !== authUser.policeStationId) {
              socket.emit('message:ack', { id: msg.id, status: 'failed', error: 'Forbidden: Cross-station message denied' });
              return;
            }
            if (!targetCityId && st.cityId) targetCityId = st.cityId;
          }

          if (targetCityId && isCityRole(role) && targetCityId !== authUser.cityId) {
            socket.emit('message:ack', { id: msg.id, status: 'failed', error: 'Forbidden: Cross-city message denied' });
            return;
          }

          db.prepare(`
            INSERT OR IGNORE INTO messages (id, sender_id, recipient_id, team_id, district_id, city_id, police_station_id, body, priority, timestamp, is_broadcast, delivery_status, delivered_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'delivered', ?)
          `).run(
            msg.id,
            userId,
            resolvedRecipientId,
            msg.teamId,
            districtId,
            targetCityId,
            targetStationId,
            msg.body,
            msg.priority,
            timestamp,
            msg.isBroadcast ? 1 : 0,
            timestamp
          );

          const payload = {
            ...msg,
            senderId: userId,
            senderName: authUser.name,
            recipientId: resolvedRecipientId,
            districtId,
            cityId: targetCityId,
            policeStationId: targetStationId,
            timestamp,
            deliveryStatus: 'delivered' as const,
            deliveredAt: timestamp,
            readAt: null,
            readBy: null,
            syncStatus: 'delivered' as const
          };

          CloudSyncService.enqueue('message', msg.id, districtId, payload);

          // Seed per-device receipts when a broadcast is sent over Socket.IO (parity with REST POST /api/messages)
          if (msg.isBroadcast) {
            try {
              const officerConds = ["role = 'officer'", 'district_id = ?', 'COALESCE(account_active, 1) = 1'];
              const officerParams: any[] = [districtId];
              if (targetStationId) {
                officerConds.push('police_station_id = ?');
                officerParams.push(targetStationId);
              } else if (targetCityId && isCityRole(role)) {
                officerConds.push('city_id = ?');
                officerParams.push(targetCityId);
              }
              const scopedOfficers = db
                .prepare(`SELECT id FROM users WHERE ${officerConds.join(' AND ')}`)
                .all(...officerParams) as Array<{ id: string }>;
              const insReceipt = db.prepare(`
                INSERT INTO message_receipts (message_id, user_id, status, delivered_at, read_at)
                VALUES (?, ?, 'delivered', ?, NULL)
                ON CONFLICT(message_id, user_id) DO NOTHING
              `);
              for (const off of scopedOfficers) {
                if (this.userSockets.has(off.id)) {
                  insReceipt.run(msg.id, off.id, timestamp);
                }
              }
            } catch {
              // Non-fatal receipt seeding
            }
          }

          const msgRooms: string[] = [this.districtDispatchersRoom(districtId)];
          let excludeSender = false;
          if (msg.isBroadcast) {
            excludeSender = true;
            if (targetCityId && isCityRole(role)) {
              msgRooms.push(this.cityRoom(targetCityId));
            } else if (role === 'station_commander' && targetStationId) {
              msgRooms.push(this.stationRoom(targetStationId));
              if (targetCityId) msgRooms.push(this.cityRoom(targetCityId));
            } else {
              msgRooms.push(this.districtGlobalRoom(districtId));
              if (targetCityId) msgRooms.push(this.cityRoom(targetCityId));
            }
          } else if (targetStationId) {
            msgRooms.push(this.stationRoom(targetStationId));
            if (targetCityId) msgRooms.push(this.cityRoom(targetCityId));
          } else if (targetCityId) {
            msgRooms.push(this.cityRoom(targetCityId));
          } else if (msg.teamId) {
            excludeSender = true;
            msgRooms.push(this.districtTeamRoom(districtId, msg.teamId));
          } else if (resolvedRecipientId) {
            msgRooms.push(this.userRoom(resolvedRecipientId));
          }

          if (excludeSender) {
            socket.to(msgRooms).emit('message:receive', payload);
          } else {
            this.io.to(msgRooms).emit('message:receive', payload);
          }

          socket.emit('message:ack', { id: msg.id, status: 'delivered', deliveredAt: timestamp, timestamp });
          socket.emit('message:receipt', { id: msg.id, deliveryStatus: 'delivered', deliveredAt: timestamp });
        } catch (error) {
          console.error('Failed to process message socket handler:', error);
          socket.emit('message:ack', { id: msg.id, status: 'failed', error: 'Database error' });
        }
      });

      // Handle Message Read Receipts -> mark messages read and notify original sender
      socket.on('message:read', (data: { id?: string; messageIds?: string[] }) => {
        try {
          const ids = Array.isArray(data?.messageIds)
            ? data.messageIds
            : typeof data?.id === 'string'
              ? [data.id]
              : [];
          const cleanIds = Array.from(new Set(ids.map(v => (typeof v === 'string' ? v.trim() : '')).filter(Boolean))).slice(0, 100);
          if (cleanIds.length === 0) return;

          const now = Date.now();
          for (const msgId of cleanIds) {
            const row = db
              .prepare('SELECT id, sender_id as senderId, district_id as districtId, delivered_at as deliveredAt, read_at as readAt, read_by as readBy FROM messages WHERE id = ?')
              .get(msgId) as
              | { id: string; senderId: string; districtId: string; deliveredAt: number | null; readAt: number | null; readBy: string | null }
              | undefined;
            if (!row || row.senderId === userId) continue;
            if (role !== 'state_admin' && row.districtId !== districtId) continue;

            const deliveredAt = row.deliveredAt || now;
            const readAt = row.readAt || now;
            const readBy = row.readBy || userId;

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
            `).run(row.id, userId, deliveredAt, readAt);

            const receiptPayload = {
              id: row.id,
              deliveryStatus: 'read' as const,
              deliveredAt,
              readAt,
              readBy
            };
            this.io.to(this.userRoom(row.senderId)).emit('message:receipt', receiptPayload);
            this.io.to(this.districtDispatchersRoom(row.districtId)).emit('message:receipt', receiptPayload);
          }
        } catch (error) {
          console.error('Failed to process message:read handler:', error);
        }
      });

      // Handle Evidence Transmissions -> routes to State Admin, District Dispatchers, City & Station rooms
      socket.on('evidence:send', (ev: {
        id: string;
        incidentId: string | null;
        assignmentId?: string | null;
        idempotencyKey?: string | null;
        description: string;
        filePath: string;
        hash: string;
        locationLat: number | null;
        locationLng: number | null;
        timestamp: number;
      }) => {
        try {
          if (!ev?.id || !ev?.filePath) {
            socket.emit('evidence:ack', { id: ev?.id, status: 'failed', error: 'Invalid evidence payload.' });
            return;
          }

          let resolvedIncidentId = ev.incidentId || null;
          let resolvedAssignmentId = ev.assignmentId || null;
          let targetCityId = cityId;
          let targetStationId = policeStationId;

          if (resolvedAssignmentId) {
            const asnRow = db
              .prepare(
                `SELECT id, incident_id as incidentId, district_id as districtId, city_id as cityId,
                        police_station_id as policeStationId, assignee_type as assigneeType, assignee_id as assigneeId
                 FROM dispatch_assignments WHERE id = ?`
              )
              .get(resolvedAssignmentId) as
              | {
                  id: string;
                  incidentId: string;
                  districtId: string;
                  cityId?: string | null;
                  policeStationId?: string | null;
                  assigneeType: string;
                  assigneeId: string;
                }
              | undefined;
            if (!asnRow || asnRow.districtId !== districtId) {
              socket.emit('evidence:ack', {
                id: ev.id,
                status: 'failed',
                error: 'Forbidden: Assignment is outside your scope.'
              });
              return;
            }
            if (
              role === 'officer' &&
              !(
                (asnRow.assigneeType === 'officer' && asnRow.assigneeId === userId) ||
                (asnRow.assigneeType === 'team' && teamId && asnRow.assigneeId === teamId)
              )
            ) {
              socket.emit('evidence:ack', {
                id: ev.id,
                status: 'failed',
                error: 'Forbidden: Officer can only attach evidence to their assigned mission.'
              });
              return;
            }
            if (!resolvedIncidentId) {
              resolvedIncidentId = asnRow.incidentId;
            }
            targetCityId = asnRow.cityId ?? targetCityId;
            targetStationId = asnRow.policeStationId ?? targetStationId;
          }

          if (resolvedIncidentId) {
            const inc = IncidentService.getIncidentById(resolvedIncidentId);
            if (!inc || !canAccessIncident(authUser, inc)) {
              socket.emit('evidence:ack', {
                id: ev.id,
                status: 'failed',
                error: 'Forbidden: Incident is outside your authority.'
              });
              return;
            }
            targetCityId = inc.cityId ?? targetCityId;
            targetStationId = inc.policeStationId ?? targetStationId;
          }

          // Duplicate / idempotency check
          const existingDup = db
            .prepare(
              `SELECT id, hash, hash_verified as hashVerified, incident_id as incidentId, assignment_id as assignmentId
               FROM evidence
               WHERE id = ? OR (? IS NOT NULL AND idempotency_key = ?)
               LIMIT 1`
            )
            .get(ev.id, ev.idempotencyKey || null, ev.idempotencyKey || null) as
            | { id: string; hash: string; hashVerified: number; incidentId: string | null; assignmentId: string | null }
            | undefined;

          if (existingDup) {
            socket.emit('evidence:ack', {
              id: ev.id,
              storedId: existingDup.id,
              status: 'delivered',
              hash: existingDup.hash,
              hashVerified: existingDup.hashVerified === 1,
              duplicate: true
            });
            return;
          }

          let finalHash = ev.hash;
          let hashVerified = 0;

          if (ev.filePath) {
            const cleanBase64 = ev.filePath.includes(',') ? ev.filePath.split(',')[1] : ev.filePath;
            const rawBytes = Buffer.from(cleanBase64, 'base64');
            const computedHash = crypto.createHash('sha256').update(rawBytes).digest('hex');

            if (!ev.hash || ev.hash.startsWith('sha256-fallback-')) {
              finalHash = computedHash;
              hashVerified = 1;
            } else {
              hashVerified = computedHash === ev.hash ? 1 : 0;
              if (!hashVerified) {
                AuditService.log(userId, `SECURITY WARNING: Evidence ${ev.id} failed SHA-256 verification`, null, districtId);
              }
            }
          }

          const safeTs = typeof ev.timestamp === 'number' && Number.isFinite(ev.timestamp) ? ev.timestamp : Date.now();
          db.prepare(`
            INSERT OR IGNORE INTO evidence (
              id, officer_id, incident_id, assignment_id, idempotency_key,
              district_id, description, file_path, hash, hash_verified, location_lat, location_lng, timestamp
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            ev.id,
            userId,
            resolvedIncidentId,
            resolvedAssignmentId,
            ev.idempotencyKey || ev.id,
            districtId,
            ev.description || 'Field Evidence',
            ev.filePath,
            finalHash,
            hashVerified,
            ev.locationLat ?? null,
            ev.locationLng ?? null,
            safeTs
          );

          if (resolvedIncidentId) {
            IncidentService.appendTimelineRecord({
              incidentId: resolvedIncidentId,
              assignmentId: resolvedAssignmentId,
              districtId,
              cityId: targetCityId,
              policeStationId: targetStationId,
              actorId: userId,
              actorName: authUser.name,
              actorRole: role,
              eventType: 'evidence.uploaded',
              summary: `Evidence ${ev.id} uploaded by ${authUser.name} (${ev.description || 'Field Evidence'})`,
              details: {
                evidenceId: ev.id,
                assignmentId: resolvedAssignmentId,
                hashVerified: hashVerified === 1,
                lat: ev.locationLat ?? null,
                lng: ev.locationLng ?? null
              },
              occurredAt: safeTs
            });
          }

          const storedEv = {
            ...ev,
            incidentId: resolvedIncidentId,
            assignmentId: resolvedAssignmentId,
            officerId: userId,
            districtId,
            cityId: targetCityId,
            policeStationId: targetStationId,
            hash: finalHash,
            hashVerified: hashVerified === 1
          };

          CloudSyncService.enqueue('evidence', ev.id, districtId, {
            ...storedEv,
            filePath: ev.filePath
          });

          this.emitScopedEvent('evidence:receive', storedEv, {
            districtId,
            cityId: targetCityId,
            policeStationId: targetStationId
          });
          if (resolvedIncidentId) {
            this.emitScopedEvent(
              'timeline:updated',
              { incidentId: resolvedIncidentId },
              { districtId, cityId: targetCityId, policeStationId: targetStationId }
            );
          }
          socket.emit('evidence:ack', { id: ev.id, status: 'delivered', hash: finalHash, hashVerified: hashVerified === 1 });

          AuditService.log(
            userId,
            `Uploaded evidence via socket: ${ev.description} (ID: ${ev.id}, Verified: ${hashVerified === 1})`,
            null,
            districtId
          );
        } catch (error) {
          console.error('Failed to process evidence socket handler:', error);
          socket.emit('evidence:ack', { id: ev.id, status: 'failed', error: 'Database error' });
        }
      });

      // Handle Push-To-Talk voice streaming scoped strictly by district / city / station
      socket.on('voice:chunk', (data: {
        audioData: string;
        channel?: string;
        policeStationId?: string | null;
      }) => {
        const channel = data.channel || 'Command';
        const targetStation =
          role === 'station_commander'
            ? authUser.policeStationId || null
            : data.policeStationId || policeStationId || null;
        const voicePayload = {
          senderId: userId,
          senderName: authUser.name,
          channel,
          districtId,
          cityId,
          policeStationId: targetStation,
          audioData: data.audioData
        };
        const voiceRooms: string[] = [];
        if (targetStation) {
          voiceRooms.push(this.stationRoom(targetStation));
          if (teamId) voiceRooms.push(this.districtTeamRoom(districtId, teamId));
          if (cityId) voiceRooms.push(this.cityRoom(cityId));
          voiceRooms.push(this.districtDispatchersRoom(districtId));
        } else if (cityId && isCityRole(role)) {
          voiceRooms.push(this.cityRoom(cityId));
          voiceRooms.push(this.districtDispatchersRoom(districtId));
        } else {
          if (teamId) voiceRooms.push(this.districtTeamRoom(districtId, teamId));
          voiceRooms.push(this.districtGlobalRoom(districtId));
        }
        this.io.to(voiceRooms).emit('voice:stream', voicePayload);
      });

      // Helper verifying caller & callee share organisational scope before relaying WebRTC signaling
      const getScopedCalleeSocket = (targetUserId: string): string | null => {
        const targetSocketId = this.userSockets.get(targetUserId);
        if (!targetSocketId) return null;
        const targetConn = this.connections.get(targetSocketId);
        if (!targetConn) return null;
        if (role === 'state_admin' || targetConn.role === 'state_admin') return targetSocketId;
        if (targetConn.districtId !== districtId) return null;
        if (isCityRole(role) && targetConn.cityId && cityId && targetConn.cityId !== cityId) return null;
        return targetSocketId;
      };

      socket.on('call:request', (data: { calleeId: string; room: string }) => {
        const targetSocketId = getScopedCalleeSocket(data.calleeId);
        if (targetSocketId) {
          this.io.to(targetSocketId).emit('call:incoming', {
            callerId: userId,
            room: data.room
          });
        }
      });

      socket.on('call:accept', (data: { callerId: string; room: string }) => {
        const targetSocketId = getScopedCalleeSocket(data.callerId);
        if (targetSocketId) {
          this.io.to(targetSocketId).emit('call:accepted', { calleeId: userId });
        }
      });

      socket.on('call:reject', (data: { callerId: string }) => {
        const targetSocketId = getScopedCalleeSocket(data.callerId);
        if (targetSocketId) {
          this.io.to(targetSocketId).emit('call:rejected', { calleeId: userId });
        }
      });

      socket.on('call:hangup', (data: { calleeId: string }) => {
        const targetSocketId = getScopedCalleeSocket(data.calleeId);
        if (targetSocketId) {
          this.io.to(targetSocketId).emit('call:ended');
        }
      });

      socket.on('disconnect', () => {
        const conn = this.connections.get(socket.id);
        if (conn) {
          console.log(`User ${conn.userId} disconnected socket ${socket.id}`);

          for (const room of socket.rooms) {
            if (room !== socket.id) {
              socket.leave(room);
            }
          }

          this.connections.delete(socket.id);
          // Only mark user Offline if no other active tab/device socket remains open
          let remainingSocketId: string | null = null;
          for (const [sid, c] of this.connections.entries()) {
            if (c.userId === conn.userId) {
              remainingSocketId = sid;
              break;
            }
          }
          if (this.userSockets.get(conn.userId) === socket.id) {
            if (remainingSocketId) {
              this.userSockets.set(conn.userId, remainingSocketId);
            } else {
              this.userSockets.delete(conn.userId);
            }
          }

          if (!remainingSocketId) {
            db.prepare("UPDATE users SET status = 'Offline' WHERE id = ?").run(conn.userId);

            const offPayload = {
              userId: conn.userId,
              districtId: conn.districtId,
              cityId: conn.cityId,
              policeStationId: conn.policeStationId,
              status: 'Offline',
              lastHeartbeat: Date.now()
            };
            this.emitScopedEvent('officer:status_change', offPayload, {
              districtId: conn.districtId,
              cityId: conn.cityId,
              policeStationId: conn.policeStationId,
              teamId: conn.teamId
            });
          }

          AuditService.log(conn.userId, `Socket connection terminated (Socket ID: ${socket.id})`, null, conn.districtId);
        }
      });
    });
  }

  private startHeartbeatSweep() {
    this.heartbeatInterval = setInterval(() => {
      const lostOfficers = HeartbeatService.checkTimeouts();
      for (const officer of lostOfficers) {
        const officerScope = db
          .prepare('SELECT city_id as cityId, police_station_id as policeStationId, team_id as teamId FROM users WHERE id = ?')
          .get(officer.id) as { cityId?: string | null; policeStationId?: string | null; teamId?: string | null } | undefined;

        const offCityId = officerScope?.cityId || null;
        const offStationId = officerScope?.policeStationId || null;

        console.log(`[TIMEOUT] Officer ${officer.name} (ID: ${officer.id}) flagged as Lost Connection`);

        const lostPayload = {
          userId: officer.id,
          districtId: officer.districtId,
          cityId: offCityId,
          policeStationId: offStationId,
          status: 'Lost Connection',
          lastHeartbeat: Date.now()
        };
        this.emitScopedEvent('officer:status_change', lostPayload, {
          districtId: officer.districtId,
          cityId: offCityId,
          policeStationId: offStationId,
          teamId: officerScope?.teamId || null
        });

        const warnPayload = {
          title: 'Officer Connection Lost',
          message: `Heartbeat timeout: Lost contact with ${officer.name}.`,
          officerId: officer.id,
          districtId: officer.districtId,
          cityId: offCityId,
          policeStationId: offStationId,
          timestamp: Date.now()
        };
        this.emitScopedEvent('incident:warning', warnPayload, {
          districtId: officer.districtId,
          cityId: offCityId,
          policeStationId: offStationId
        });
      }
    }, 10000);
    if (typeof this.heartbeatInterval.unref === 'function') {
      this.heartbeatInterval.unref();
    }
    this.io.httpServer?.once('close', () => {
      if (this.heartbeatInterval) {
        clearInterval(this.heartbeatInterval);
        this.heartbeatInterval = null;
      }
    });
  }
}
