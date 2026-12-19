# Contributing to HERO

Thank you for contributing to **HERO (Hybrid Emergency Response & Operations)**!

## Local Development Setup

```bash
# Install root, backend, and frontend dependencies
npm run install:all

# Optional standalone subprojects
npm install --prefix gis-3d-explorer
npm install --prefix safewalk-main

# Copy environment templates (never commit populated .env files)
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env.local
cp safewalk-main/.env.example safewalk-main/.env

# Start backend (:5001) and frontend (:3005)
npm run dev
```

## Verification Before Submitting Changes

```bash
npm run build --prefix backend
npm test --prefix backend
npx --prefix frontend tsc --noEmit -p frontend/tsconfig.json
npm test --prefix frontend
npm run lint --prefix frontend
npm test --prefix safewalk-main
```

## Repository Conventions

- **Keep offline-first resilience intact:** Changes to operational flows should continue working when internet connectivity is absent.
- **Preserve RBAC & scope isolation:** Enforce permissions server-side in `backend/src/auth/permissions.ts` and `backend/src/middleware/authMiddleware.ts`—never trust client-supplied scope IDs.
- **Re-publish 3D GIS changes:** After editing `gis-3d-explorer/src/`, run `npm run build:gis3d` to sync into `frontend/public/gis-3d/`.
- **Database changes:** Keep SQLite (`backend/src/config/db.ts`) and Supabase PostgreSQL (`supabase/migrations/`) schemas aligned.
- **No secrets in Git:** Never commit `.env*`, private keys, or real operational credentials.
- **Honest labeling:** Clearly mark heuristic, simulated, or static fallback logic as such in both code and documentation.
