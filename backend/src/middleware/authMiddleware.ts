import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { UserRole } from '../types';

export const JWT_SECRET = process.env.JWT_SECRET || 'tactical_secret_key';
export const HERO_GATEWAY_KEY = process.env.HERO_GATEWAY_KEY || 'hero-gateway-dev-key';

if (!process.env.JWT_SECRET) {
  console.warn('[SECURITY] JWT_SECRET env var not set; using development fallback secret.');
}

export interface AuthTokenPayload {
  id: string;
  badgeNumber: string;
  role: UserRole;
  name: string;
  teamId: string | null;
  districtId: string;
  policeStationId?: string | null;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthTokenPayload;
  isGatewayClient?: boolean;
}

export function verifyJwtToken(token: string): AuthTokenPayload {
  return jwt.verify(token, JWT_SECRET) as AuthTokenPayload;
}

export function authenticateJWT(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: Security token missing.' });
  }

  const token = authHeader.split(' ')[1];
  try {
    req.user = verifyJwtToken(token);
    next();
  } catch (err) {
    return res.status(403).json({ error: 'Forbidden: Invalid or expired security token.' });
  }
}

export function authenticateGatewayOrJWT(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const rawGatewayKey = req.headers['x-hero-gateway-key'];
  const providedGatewayKey = Array.isArray(rawGatewayKey) ? rawGatewayKey[0] : rawGatewayKey;

  if (providedGatewayKey && providedGatewayKey.trim() === HERO_GATEWAY_KEY) {
    req.isGatewayClient = true;
    return next();
  }

  return authenticateJWT(req, res, next);
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized.' });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        error: `Forbidden: Requires role [${allowedRoles.join(' or ')}].`
      });
    }
    next();
  };
}
