# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in **HERO**, please do **not** open a public issue containing exploit details or credentials. Report it privately to the repository maintainers with:

- Affected component (`backend/`, `frontend/`, `safewalk-main/`, `supabase/`, or Android native plugins)
- Steps to reproduce
- Impact assessment and suggested remediation

## Implemented Safeguards

- HS256-pinned JWT authentication with authoritative SQLite user/scope re-hydration on every request (`backend/src/middleware/authMiddleware.ts`)
- Strict 6-role RBAC & 17-permission matrix (`backend/src/auth/permissions.ts`)
- Separate API-key authentication for automated SMS gateway relays (`x-hero-gateway-key`)
- Helmet headers, CORS allowlist, `10mb` JSON body cap, global & login rate limiting (`backend/src/index.ts`)
- Scoped Socket.IO rooms and Electron `contextIsolation: true` / `nodeIntegration: false`

See [docs/SECURITY_AND_COMPLIANCE.md](docs/SECURITY_AND_COMPLIANCE.md) for the complete control matrix and pre-production hardening checklist.

## Secret Handling Rules

- Never commit `.env`, `.env.local`, `*.pem`, or real API keys/PINs.
- Use `backend/.env.example`, `frontend/.env.example`, and `safewalk-main/.env.example` as templates.
- Always set `NODE_ENV=production`, `JWT_SECRET`, and `HERO_GATEWAY_KEY` in production deployments.
