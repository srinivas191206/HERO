import express, { Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import db, { getActiveDistrictId } from '../config/db';
import { AuditService } from '../services/audit/AuditService';
import { CloudSyncService } from '../services/sync/CloudSyncService';
import { authenticateJWT, AuthenticatedRequest, JWT_SECRET } from '../middleware/authMiddleware';
import { isCityRole } from '../auth/permissions';
import { UserRole } from '../types';

const router = express.Router();

interface UserDbRow {
  id: string;
  badge_number: string;
  pin_hash: string;
  name: string;
  role: UserRole;
  status: string;
  battery: number;
  team_id: string | null;
  district_id: string;
  city_id: string | null;
  police_station_id: string | null;
  account_active?: number;
}

// POST /api/auth/login
router.post('/login', async (req: express.Request, res: express.Response) => {
  const rawBadge = typeof req.body?.badgeNumber === 'string' ? req.body.badgeNumber.trim() : '';
  const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';

  if (!rawBadge || !pin) {
    return res.status(400).json({ error: 'Badge number and PIN are required.' });
  }

  try {
    const user = db.prepare(`
      SELECT id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, city_id, police_station_id, COALESCE(account_active, 1) as account_active
      FROM users WHERE LOWER(badge_number) = LOWER(?)
    `).get(rawBadge) as UserDbRow | undefined;

    if (!user) {
      AuditService.log(null, `Failed login attempt: Invalid badge number "${rawBadge}"`, req.ip || null);
      return res.status(401).json({ error: 'Invalid badge number or PIN.' });
    }

    if (user.account_active === 0) {
      AuditService.log(user.id, `Blocked login attempt for deactivated account "${rawBadge}"`, req.ip || null, user.district_id);
      return res.status(403).json({ error: 'Account is deactivated. Contact your City or District Commander.' });
    }

    const isMatch = bcrypt.compareSync(pin, user.pin_hash);
    if (!isMatch) {
      AuditService.log(null, `Failed login attempt: Incorrect PIN for badge "${rawBadge}"`, req.ip || null, user.district_id);
      return res.status(401).json({ error: 'Invalid badge number or PIN.' });
    }

    // District-to-State and State HQ connectivity is strictly online-only.
    if (user.role === 'state_admin') {
      const online = await CloudSyncService.checkCloudReachable(true);
      if (!online) {
        return res.status(503).json({
          error: 'State Command HQ & District-to-State connectivity are online-only. Connect to internet/State Cloud to log in as State Admin; Police Dashboards (District, Station, Officer) remain available offline.',
          onlineOnly: true
        });
      }
    }

    const effectiveDistrictId = user.id === 'u_disp1' ? getActiveDistrictId() : user.district_id;
    const district = db.prepare('SELECT id, code, name FROM districts WHERE id = ?').get(effectiveDistrictId) as
      | { id: string; code: string; name: string }
      | undefined;

    const station = user.police_station_id
      ? (db.prepare('SELECT id, name, district_id as districtId, city_id as cityId, circle_name as circleName FROM police_stations WHERE id = ?').get(user.police_station_id) as
          | { id: string; name: string; districtId: string; cityId?: string | null; circleName?: string | null }
          | undefined)
      : undefined;

    const effectiveCityId = user.city_id || station?.cityId || null;
    const city = effectiveCityId
      ? (db.prepare('SELECT id, code, name, district_id as districtId, jurisdiction_type as jurisdictionType, status FROM cities WHERE id = ?').get(effectiveCityId) as
          | { id: string; code: string; name: string; districtId: string; jurisdictionType: string; status: string }
          | undefined)
      : undefined;

    if (isCityRole(user.role)) {
      if (!city || city.status !== 'active' || city.districtId !== effectiveDistrictId) {
        return res.status(403).json({
          error: 'Account does not have an active City/Jurisdiction assignment within its district.'
        });
      }
    }

    if (user.role === 'station_commander') {
      if (!station || station.districtId !== effectiveDistrictId) {
        return res.status(403).json({
          error: 'Station Commander account does not have a valid Police Station assignment within its district.'
        });
      }
    }

    const initialStatus = 'Available';
    db.prepare('UPDATE users SET status = ? WHERE id = ?').run(initialStatus, user.id);

    const token = jwt.sign(
      {
        id: user.id,
        badgeNumber: user.badge_number,
        role: user.role,
        name: user.name,
        teamId: user.team_id,
        districtId: effectiveDistrictId,
        cityId: effectiveCityId,
        policeStationId: user.police_station_id || null
      },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    AuditService.log(user.id, `User logged in successfully: ${user.name} (${user.role})`, req.ip || null, effectiveDistrictId);

    res.json({
      token,
      user: {
        id: user.id,
        badgeNumber: user.badge_number,
        name: user.name,
        role: user.role,
        status: initialStatus,
        battery: user.battery,
        teamId: user.team_id,
        districtId: effectiveDistrictId,
        districtName: district?.name || 'District Hub',
        districtCode: district?.code || 'ELR',
        cityId: effectiveCityId,
        cityName: city?.name || null,
        cityCode: city?.code || null,
        jurisdictionType: city?.jurisdictionType || null,
        policeStationId: user.police_station_id || null,
        policeStationName: station?.name || null
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Internal tactical server error.' });
  }
});

// GET /api/auth/me
router.get('/me', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ error: 'Unauthorized.' });
  }

  try {
    const user = db.prepare(`
      SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.status, u.battery,
             u.team_id as teamId, u.district_id as districtId,
             COALESCE(u.city_id, ps.city_id) as cityId,
             u.police_station_id as policeStationId,
             d.name as districtName, d.code as districtCode,
             c.name as cityName, c.code as cityCode, c.jurisdiction_type as jurisdictionType,
             ps.name as policeStationName
      FROM users u
      LEFT JOIN districts d ON u.district_id = d.id
      LEFT JOIN police_stations ps ON u.police_station_id = ps.id
      LEFT JOIN cities c ON COALESCE(u.city_id, ps.city_id) = c.id
      WHERE u.id = ?
    `).get(req.user.id) as any;

    if (!user) {
      return res.status(404).json({ error: 'User profile not found.' });
    }

    res.json({ user });
  } catch (error) {
    console.error('Auth check error:', error);
    res.status(500).json({ error: 'Internal database error.' });
  }
});

// POST /api/auth/logout
router.post('/logout', authenticateJWT, (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ error: 'Unauthorized.' });
  }

  try {
    db.prepare("UPDATE users SET status = 'Offline' WHERE id = ?").run(req.user.id);
    AuditService.log(req.user.id, `User logged out: ${req.user.name}`, req.ip || null, req.user.districtId);
    res.json({ success: true, message: 'Logged out successfully.' });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({ error: 'Internal database error.' });
  }
});

export default router;
