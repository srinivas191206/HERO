import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import http from 'http';
import os from 'os';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

// Load backend/.env regardless of process CWD (e.g. when launched by Electron from frontend/)
for (const candidate of [
  path.resolve(__dirname, '../.env'),
  path.resolve(__dirname, '../../.env')
]) {
  if (fs.existsSync(candidate)) {
    dotenv.config({ path: candidate });
    break;
  }
}

import { initDatabase, getActiveDistrictId, getDbPath } from './config/db';
import authRoutes from './routes/auth';
import apiRoutes from './routes/api';
import { SocketManager } from './sockets/socketManager';
import { CloudSyncService } from './services/sync/CloudSyncService';

function getLanIPs(): string[] {
  const ips: string[] = [];
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const net of interfaces[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

export function createHeroApp() {
  initDatabase();

  const app = express();

  // SEC-04: HTTP security headers via helmet (CSP disabled — API-only server with no HTML output)
  app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  }));
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  // SEC-03: CORS origin allowlist (always allows local loopback, LAN subnets, and Capacitor/Electron origins)
  const allowedOrigins: string[] = process.env.HERO_ALLOWED_ORIGINS
    ? process.env.HERO_ALLOWED_ORIGINS.split(',').map(o => o.trim()).filter(Boolean)
    : ['http://localhost:3000', 'http://localhost:3005', 'http://127.0.0.1:3005', 'http://localhost:5001', 'capacitor://localhost', 'http://localhost', 'https://localhost'];

  app.use(cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (e.g. Capacitor native webview, Electron, curl tools, mobile apps)
      if (!origin) return callback(null, true);
      if (allowedOrigins.includes(origin)) return callback(null, true);
      // Allow any localhost, loopback, or private LAN IP (192.168.x, 10.x, 172.16-31.x) for offline router mode
      if (/^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(origin)) {
        return callback(null, true);
      }
      if (/^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin)) {
        return callback(null, true);
      }
      callback(new Error(`CORS: origin '${origin}' is not permitted.`));
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-hero-gateway-key', 'x-hero-device-id', 'x-requested-with']
  }));

  app.use(express.json({ limit: '10mb' }));

  // SEC-02: Global rate limiter — configurable via HERO_RATE_LIMIT_MAX; 1000/15m in production, 5000/15m in dev
  const envRateMax = Number(process.env.HERO_RATE_LIMIT_MAX);
  const globalRateMax =
    Number.isFinite(envRateMax) && envRateMax > 0
      ? Math.round(envRateMax)
      : process.env.NODE_ENV === 'production'
        ? 1000
        : 5000;
  const globalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: globalRateMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests. Please try again later.' }
  });
  app.use('/api', globalLimiter);

  // SEC-02: Strict login rate limiter — 10 attempts per 15 minutes per IP
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many login attempts. Please try again in 15 minutes.' }
  });
  app.use('/api/auth/login', loginLimiter);

  app.use('/api/auth', authRoutes);
  app.use('/api', apiRoutes);

  // SEC-05: /health returns only minimal non-operational data — no districtId, LAN IPs or sync status
  app.get('/health', (req, res) => {
    res.json({
      status: 'Operational',
      timestamp: Date.now()
    });
  });

  // Global error handler — ensures malformed JSON, CORS rejections, or unhandled route errors
  // return clean JSON without leaking stack traces or crashing the server process.
  app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      return next(err);
    }
    if (err instanceof SyntaxError && 'body' in err) {
      return res.status(400).json({ error: 'Malformed JSON request body.' });
    }
    if (typeof err?.message === 'string' && err.message.startsWith('CORS:')) {
      return res.status(403).json({ error: err.message });
    }
    const statusCode = Number(err?.status || err?.statusCode) || 500;
    console.error(`[HTTP ${statusCode}] ${req.method} ${req.path}:`, err?.message || err);
    return res.status(statusCode >= 400 && statusCode < 600 ? statusCode : 500).json({
      error: statusCode < 500 ? (err?.message || 'Request rejected.') : 'Internal server error.'
    });
  });

  const server = http.createServer(app);
  const socketManager = new SocketManager(server);
  app.set('socketManager', socketManager);

  return { app, server, socketManager };
}

export function startHeroServer(portOverride?: number) {
  const { app, server, socketManager } = createHeroApp();
  const port = portOverride ?? Number(process.env.PORT || 5001);

  // Immediately pull any cloud-assigned districts/officers on boot if online, then keep syncing
  if (CloudSyncService.getCloudConfig().configured) {
    CloudSyncService.pullAllFromCloud().catch(() => {});
  }
  CloudSyncService.startAutoSync(20000);

  server.listen(port, '0.0.0.0', () => {
    const lanIPs = getLanIPs();
    console.log(`========================================================`);
    console.log(` HERO DISTRICT COMMAND NODE RUNNING`);
    console.log(` Port: ${port}`);
    console.log(` Active District: ${getActiveDistrictId()}`);
    console.log(` LAN IPs: ${lanIPs.length ? lanIPs.join(', ') : 'localhost only'}`);
    console.log(` Database: ${getDbPath()}`);
    console.log(`========================================================`);
  });

  const stop = () => {
    CloudSyncService.stopAutoSync();
    socketManager.stop();
    server.close();
  };

  return { app, server, socketManager, stop };
}

if (require.main === module) {
  process.on('unhandledRejection', (reason) => {
    console.error('[FATAL-GUARD] Unhandled promise rejection:', reason);
  });
  process.on('uncaughtException', (err) => {
    console.error('[FATAL-GUARD] Uncaught exception:', err?.message || err);
  });
  startHeroServer();
}
