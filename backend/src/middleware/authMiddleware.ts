import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import db, { getActiveDistrictId } from '../config/db';
import { UserRole } from '../types';
import { hasPermission, isCityRole, Permission } from '../auth/permissions';

const IS_PRODUCTION = process.env.NODE_ENV === 'production';

if (IS_PRODUCTION && !process.env.JWT_SECRET) {
  throw new Error('[SECURITY] JWT_SECRET environment variable must be configured in production.');
}

export const JWT_SECRET = process.env.JWT_SECRET || 'tactical_secret_key';

if (!process.env.JWT_SECRET) {
  console.warn('[SECURITY] JWT_SECRET env var not set; using development fallback secret.');
}

export function getConfiguredGatewayKey(): string | null {
  const configured = process.env.HERO_GATEWAY_KEY?.trim();
  if (configured) return configured;
  if (IS_PRODUCTION) return null;
  // SEC-07: Warn clearly when development fallback key is in use
  console.warn('[SECURITY] HERO_GATEWAY_KEY env var not set; using development gateway key fallback. Set HERO_GATEWAY_KEY in production.');
  return 'hero-gateway-dev-key';
}

export const HERO_GATEWAY_KEY = getConfiguredGatewayKey() || '';

export interface AuthTokenPayload {
  id: string;
  badgeNumber: string;
  role: UserRole;
  name: string;
  teamId: string | null;
  districtId: string;
  cityId?: string | null;
  policeStationId?: string | null;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthTokenPayload;
  isGatewayClient?: boolean;
}

export function verifyJwtToken(token: string): AuthTokenPayload {
  // SEC-01: Explicitly pin algorithm to prevent 'none' algorithm bypass attacks
  return jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }) as AuthTokenPayload;
}

/**
 * Hydrates authoritative user context and scope from SQLite so stale tokens or missing
 * jurisdiction/station assignments never grant broader access.
 */
export function resolveAuthoritativeUser(tokenPayload: AuthTokenPayload): {
  user?: AuthTokenPayload;
  errorStatus?: number;
  errorMessage?: string;
} {
  const dbUser = db
    .prepare(`
      SELECT id, badge_number as badgeNumber, name, role, team_id as teamId,
             district_id as districtId, city_id as cityId, police_station_id as policeStationId,
             COALESCE(account_active, 1) as accountActive
      FROM users WHERE id = ?
    `)
    .get(tokenPayload.id) as
    | {
        id: string;
        badgeNumber: string;
        name: string;
        role: UserRole;
        teamId: string | null;
        districtId: string;
        cityId?: string | null;
        policeStationId?: string | null;
        accountActive?: number;
      }
    | undefined;

  if (!dbUser) {
    return { errorStatus: 401, errorMessage: 'Unauthorized: User account no longer exists.' };
  }
  if (dbUser.accountActive === 0) {
    return { errorStatus: 403, errorMessage: 'Forbidden: Account is deactivated.' };
  }

  let effectiveCityId = dbUser.cityId ?? null;
  if (!effectiveCityId && dbUser.policeStationId) {
    const st = db
      .prepare('SELECT city_id as cityId FROM police_stations WHERE id = ?')
      .get(dbUser.policeStationId) as { cityId?: string | null } | undefined;
    effectiveCityId = st?.cityId ?? null;
  }

  if (isCityRole(dbUser.role)) {
    if (!effectiveCityId) {
      return {
        errorStatus: 403,
        errorMessage: 'Forbidden: City account is missing a valid jurisdiction assignment.'
      };
    }
    const cityRow = db
      .prepare("SELECT id, district_id as districtId, status FROM cities WHERE id = ?")
      .get(effectiveCityId) as { id: string; districtId: string; status: string } | undefined;
    if (!cityRow || cityRow.status !== 'active' || cityRow.districtId !== dbUser.districtId) {
      return {
        errorStatus: 403,
        errorMessage: 'Forbidden: Assigned jurisdiction is inactive or mismatched with district.'
      };
    }
  }

  if (dbUser.role === 'station_commander') {
    if (!dbUser.policeStationId) {
      return {
        errorStatus: 403,
        errorMessage: 'Forbidden: Station Commander account is missing a police station assignment.'
      };
    }
    const stationRow = db
      .prepare('SELECT id, district_id as districtId FROM police_stations WHERE id = ?')
      .get(dbUser.policeStationId) as { id: string; districtId: string } | undefined;
    if (!stationRow || stationRow.districtId !== dbUser.districtId) {
      return {
        errorStatus: 403,
        errorMessage: 'Forbidden: Assigned police station is missing or mismatched with district.'
      };
    }
  }

  const effectiveDistrictId = dbUser.id === 'u_disp1' ? getActiveDistrictId() : dbUser.districtId;

  return {
    user: {
      id: dbUser.id,
      badgeNumber: dbUser.badgeNumber,
      role: dbUser.role,
      name: dbUser.name,
      teamId: dbUser.teamId,
      districtId: effectiveDistrictId,
      cityId: effectiveCityId,
      policeStationId: dbUser.policeStationId ?? null
    }
  };
}

const supabaseTokenCache = new Map<string, { localUserId: string; expiresAt: number }>();

async function verifySupabaseCloudToken(token: string): Promise<AuthTokenPayload | null> {
  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const supabaseAnon = process.env.SUPABASE_ANON_KEY?.trim();
  if (!supabaseUrl || !supabaseAnon) return null;

  // Never forward alg=none tokens
  try {
    const headerPart = token.split('.')[0];
    if (headerPart) {
      const hdr = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8'));
      if (!hdr?.alg || String(hdr.alg).toLowerCase() === 'none') return null;
    }
  } catch {
    return null;
  }

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const cached = supabaseTokenCache.get(tokenHash);
  if (cached && cached.expiresAt > Date.now()) {
    return { id: cached.localUserId } as AuthTokenPayload;
  }

  const authRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: supabaseAnon, Authorization: `Bearer ${token}` }
  });
  if (!authRes.ok) return null;
  const authUser = (await authRes.json()) as { id?: string };
  if (!authUser?.id) return null;

  const profRes = await fetch(
    `${supabaseUrl}/rest/v1/users?auth_user_id=eq.${encodeURIComponent(authUser.id)}&select=id,badge_number,role`,
    { headers: { apikey: supabaseAnon, Authorization: `Bearer ${token}` } }
  );
  if (!profRes.ok) return null;
  const rows = (await profRes.json()) as Array<{ id: string; badge_number: string; role: UserRole }>;
  const row = rows?.[0];
  if (!row) return null;

  // Match authoritative local SQLite user by id or badge_number
  const localRow = db
    .prepare('SELECT id FROM users WHERE id = ? OR LOWER(badge_number) = LOWER(?) LIMIT 1')
    .get(row.id, row.badge_number) as { id: string } | undefined;
  if (!localRow) return null;

  supabaseTokenCache.set(tokenHash, {
    localUserId: localRow.id,
    expiresAt: Date.now() + 60_000
  });
  return { id: localRow.id } as AuthTokenPayload;
}

export async function authenticateJWT(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: Security token missing.' });
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = verifyJwtToken(token);
    const resolved = resolveAuthoritativeUser(decoded);
    if (!resolved.user) {
      return res.status(resolved.errorStatus || 403).json({ error: resolved.errorMessage || 'Forbidden.' });
    }
    req.user = resolved.user;
    req.isGatewayClient = false;
    return next();
  } catch {
    try {
      const cloudIdentity = await verifySupabaseCloudToken(token);
      if (cloudIdentity) {
        const resolved = resolveAuthoritativeUser(cloudIdentity);
        if (!resolved.user) {
          return res.status(resolved.errorStatus || 403).json({ error: resolved.errorMessage || 'Forbidden.' });
        }
        req.user = resolved.user;
        req.isGatewayClient = false;
        return next();
      }
    } catch {
      // Fall through to 403
    }
    return res.status(403).json({ error: 'Forbidden: Invalid or expired security token.' });
  }
}

function isValidGatewayHeader(req: Request): boolean {
  const configuredKey = getConfiguredGatewayKey();
  if (!configuredKey) return false;
  const rawGatewayKey = req.headers['x-hero-gateway-key'];
  const providedGatewayKey = Array.isArray(rawGatewayKey) ? rawGatewayKey[0] : rawGatewayKey;
  return Boolean(providedGatewayKey && providedGatewayKey.trim() === configuredKey);
}

/**
 * Pure machine-to-machine gateway authentication (explicitly refuses JWT human tokens).
 */
export function authenticateGatewayOnly(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (isValidGatewayHeader(req)) {
    req.isGatewayClient = true;
    req.user = undefined;
    return next();
  }
  return res.status(401).json({ error: 'Unauthorized: Valid machine gateway key required.' });
}

/**
 * Accepts EITHER valid gateway hardware/relay credentials OR an authenticated human user
 * holding the required operational permission. Never shares human admin privileges with gateway keys.
 */
export function authenticateGatewayOrPermission(requiredPermission?: Permission) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (isValidGatewayHeader(req)) {
      req.isGatewayClient = true;
      req.user = undefined;
      return next();
    }

    return authenticateJWT(req, res, () => {
      if (requiredPermission && !hasPermission(req.user?.role, requiredPermission)) {
        return res.status(403).json({ error: `Forbidden: Missing permission [${requiredPermission}].` });
      }
      next();
    });
  };
}

export const authenticateGatewayOrJWT = authenticateGatewayOrPermission();

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (req.isGatewayClient || !req.user) {
      return res.status(401).json({ error: 'Unauthorized: Human user session required.' });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        error: `Forbidden: Requires role [${allowedRoles.join(' or ')}].`
      });
    }
    next();
  };
}

export function requirePermission(permission: Permission) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (req.isGatewayClient || !req.user) {
      return res.status(401).json({ error: 'Unauthorized: Human user session required.' });
    }
    if (!hasPermission(req.user.role, permission)) {
      return res.status(403).json({
        error: `Forbidden: Role "${req.user.role}" lacks permission [${permission}].`
      });
    }
    next();
  };
}
