# HERO Unified Command & Field Frontend (`frontend/`)

This Next.js 16 App Router workspace builds the static web bundle (`frontend/out/`), the Electron desktop shell (`frontend/electron.js`), and the Capacitor 8 Android applications (`police` and `receiver` flavors).

## Included Portals

- **State (`/admin`)** — Statewide oversight, hierarchy provisioning, and audit log viewer
- **District (`/command`)** — Cross-city live map, disaster intelligence panels, and district analytics
- **City (`/city/*`)** — Triage queue, R2 allocation workbench, dispatch management, escalations, and 2D/3D GIS
- **Station (`/station`)** — Station workspace, broadcast receipt tracking, shift log, and After-Action PDFs
- **Officer (`/officer`)** — Offline incident capture, mission queue, and Nearby Connections `P2P_CLUSTER` relay
- **Receiver (`/receiver`)** — Automated `HERO-SOS|` SMS gateway console and diagnostics
- **3D GIS (`/explorer-3d`)** — Embedded CesiumJS 3D explorer served from `public/gis-3d/`

## Commands

```bash
npm run dev       # Start Next.js dev server on http://localhost:3005
npm run build     # Export static bundle to frontend/out/
npm test          # Compile core TS services/utils and run tests/*.test.mjs (16/16)
npm run lint      # Run ESLint
npm run electron:start
```

See the root [README.md](../README.md) and [docs/SETUP_AND_EXECUTION.md](../docs/SETUP_AND_EXECUTION.md) for full monorepo setup.
