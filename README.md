# Tala

An IoT-enabled RFID laboratory attendance, workstation seat-mapping, and attendance enforcement system. Tala replaces paper logbooks with ESP32 RFID kiosk tap-ins, live-camera QR workstation claiming, geofenced remote time-outs, and a live WebSocket seat map.

## Features

- **RFID tap-in/out** from ESP32 kiosks (RC522 reader, 16x2 LCD, buzzer) over MQTT, with an offline queue (LittleFS) flushed via `POST /api/v1/iot/telemetry`.
- **Schedule-aware check-in** against room class schedules and rosters. Each tap is classified `PRESENT`, `LATE` or `ABSENT`; the instructor can override.
- **QR workstation claim** with a live camera (no gallery uploads) plus GPS verified against the lab geofence (30–50 m). Out-of-range claims return `422 OUT_OF_GEOFENCE`.
- **Automatic PC release** at class end, then a 30-minute grace window for geolocation-backed Remote Time-Out (else `UNVERIFIED_EXIT`, queued for instructor review).
- **Live seat map** over WebSocket. Instructors see their current class; custodians see the whole lab.
- **Kiosk card enrollment** driven from the custodian web UI.
- **Privacy (RA 10173):** RFID UIDs stored only as HMAC-SHA256 hashes, Argon2id passwords, GPS captured only on user action.

## Roles

| Role | Can do |
| :--- | :--- |
| `STUDENT` | Claim a PC (QR + GPS), remote time-out, view own history |
| `INSTRUCTOR` | Live seat map, review unverified exits, override results, absence report, CSV export |
| `CUSTODIAN` | Manage labs, PCs, QR tokens, schedules, rosters, users, RFID cards |

## Stack

- **Backend:** Node.js 22+, TypeScript, Fastify, PostgreSQL 17, MQTT (Eclipse Mosquitto), `@fastify/websocket`
- **Frontend:** React 19, Vite, Tailwind CSS v4, Leaflet, jsQR
- **Firmware:** ESP32 (PlatformIO), in a separate repo
- **Deployment:** Docker Compose, Caddy, Cloudflare Tunnel

## Repository layout

```
backend/    Fastify API, MQTT ingestion, WebSocket hub, ticker, migrations, tests
frontend/   React SPA (student mobile PWA, instructor and custodian desktop)
broker/     Mosquitto config; gen-passwd.sh builds passwd and acl from .env
docs/       PRODUCT.md, PRD.md, SPEC.md (source of truth), DESIGN.md
AGENTS.md   Architecture manual
```

## Getting started

Requires Node.js 22+, Docker, and npm.

### 1. Configure

```bash
cp .env.example .env
```

Fill in the secrets (`POSTGRES_PASSWORD`, `JWT_SECRET`, `RFID_HMAC_SECRET`, `KIOSK_SECRET`, MQTT passwords, custodian login). Keep secrets in the root `.env` only. `backend/.env` is for host-only overrides (see `backend/.env.example`).

### 2. Start infrastructure

```bash
./broker/gen-passwd.sh        # builds broker passwd + acl from .env
docker compose up -d          # postgres :5432, mosquitto :1883, backend :3000
```

### 3. Backend (host dev)

```bash
cd backend
npm install
npm run migrate
npm run db:seed               # dev data; every account gets SEED_PASSWORD from backend/.env (refuses production)
npm run dev
```

### 4. Frontend

```bash
cd frontend
npm install
npm run dev                   # proxies /api (and WebSocket) to localhost:3000
```

## Common commands

| Where | Command | Purpose |
| :--- | :--- | :--- |
| backend | `npm test` | Tests (real PostgreSQL). Set `TEST_DATABASE_URL`; DB suites skip without it. **TRUNCATEs every table, use a throwaway DB.** |
| backend | `npm run typecheck` / `npm run build` | Type-check / compile to `dist/` |
| backend | `npm run db:fresh` | Reset and reseed the database |
| backend | `npm run smoke:kiosk` | Live kiosk tap path check (stack up) |
| backend | `npm run enroll:card -- <email>` | Bind a physical card; tap it on the kiosk within 60 s |
| frontend | `npm run lint` / `npm test` / `npm run build` | Lint / unit tests / production build |

## Notes

- Run exactly **one** backend instance: the 1-minute ticker and WebSocket hub are in-process.
- Production runs compiled output (`node dist/server.js`), not `tsx`.
- A kiosk has a fixed `kiosk_id` and logs in to the broker with it; the custodian assigns it to a lab in the web UI.

## Documentation

- [docs/PRODUCT.md](docs/PRODUCT.md): proposal and scope
- [docs/PRD.md](docs/PRD.md): requirements (`FR-01`–`FR-14`, `NFR-01`–`NFR-04`)
- [docs/SPEC.md](docs/SPEC.md): state machine, schema, API/MQTT/WebSocket contracts, kiosk LCD states
- [docs/DESIGN.md](docs/DESIGN.md): Aether Desktop design tokens
- [AGENTS.md](AGENTS.md): architecture and contributor guidelines
