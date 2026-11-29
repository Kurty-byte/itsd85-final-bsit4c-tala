# Tala

An IoT-enabled RFID laboratory attendance, workstation seat-mapping, and attendance enforcement system.  
**Live URL:** [https://tala.velascokvm.me](https://tala.velascokvm.me) · **API docs:** [https://tala.velascokvm.me/api/docs](https://tala.velascokvm.me/api/docs)  
**Team:** Kurt Vincent M. Velasco (Sole Developer — Project Lead, Full-Stack, IoT & DevOps) · **Section:** BSIT-4C (ITSD 85) · **Adviser/Instructor:** Rinante M. Buntod

---

## Features (by role)

- **`STUDENT`**
  - RFID door tap-in/out on ESP32 kiosks (RC522 reader, 16×2 LCD, buzzer) with schedule & roster validation, automatic `PRESENT` / `LATE` / `ABSENT` classification, and safe idempotent re-taps.
  - Live-camera QR workstation claiming (`getUserMedia` + `jsQR`, gallery uploads blocked) paired with one-time Browser Geolocation verification against the lab's geofence (`30–150 m`).
  - 30-minute post-class grace window for geolocation-backed Remote Time-Out after automatic PC release.
  - Mobile-first PWA with active session countdowns, today's schedule, monthly attendance calendar, history, and room-use request submission.
- **`INSTRUCTOR`**
  - Real-time WebSocket Live Seat Map scoped to the instructor's current class, showing PC occupancy, door queue, on-screen workstation QR modal, and offline fallback banners.
  - Human-in-the-loop Anomaly Review Queue (`PENDING_REVIEW` → `APPROVED` / `REJECTED`) for unverified exits, manual attendance result overrides, and 1-step manual check-in / seat / checkout / PC reassignment fallbacks.
  - Class roster management (search, paste, CSV resolve), absence reports, attendance sheet PDFs, CSV exports, and student room-use request endorsement.
- **`CUSTODIAN`**
  - Lab-wide Live Map with live kiosk presence/offline-queue badges, workstation status management (`AVAILABLE` / `OCCUPIED` / `MAINTENANCE`), QR token rotation, and printable 2.5" × 2.5" QR sticker PDFs.
  - Full management of kiosks, laboratories (interactive Leaflet geofence picker), subjects, sections (many-to-many bindings), class schedules, and users (all-or-nothing CSV imports).
  - Match-or-Create Bulk Student & RFID Card Enrollment with continuous kiosk `ENROLL` mode (`SINGLE` 60 s / `BULK` 180 s) over MQTT/WebSocket, PC usage audit history, and room-use request approval with printable permission slips.
- **`ADMIN`**
  - System Health dashboard (PostgreSQL latency, MQTT broker state, ticker liveness, WebSocket client count, kiosk fleet, backup freshness).
  - Append-only Audit Log viewer with filters, CSV/PDF export, staff (`ADMIN` / `CUSTODIAN`) account management with `LAST_ADMIN`/`SELF_LOCKOUT` guards, atomic Next Semester advancement, and AES-256-GCM encrypted database backup management.

---

## Architecture

```mermaid
graph LR
  Browser["Browser (Phone / Desktop)"] -->|HTTPS| Tunnel["Cloudflare Tunnel"]
  Tunnel --> Caddy["Caddy Proxy (:8080)"]
  Caddy -->|"/"| Web["React 19 SPA (Nginx)"]
  Caddy -->|"/api/* & WS"| API["Fastify API (:3000)"]
  ESP32["ESP32 RFID Kiosk"] <-->|"LAN MQTT :1883"| Mosquitto["Eclipse Mosquitto"]
  ESP32 -->|"Offline Batch HTTP"| API
  Mosquitto <-->|"mqtt.js"| API
  API --> PG[("PostgreSQL 17 (named volume)")]
```

*(Exported diagram sources and high-resolution images are stored under `docs/diagrams/`.)*

---

## Tech stack

- **Frontend:** React 19, Vite, TypeScript, Tailwind CSS v4, shadcn/ui, TanStack Query & Table, Leaflet, jsQR, jsPDF
- **Backend:** Node.js 22+, TypeScript, Fastify 5 (`@fastify/helmet`, `@fastify/cors`, `@fastify/jwt`, `@fastify/rate-limit`, `@fastify/websocket`), TypeBox, Argon2id
- **Database:** PostgreSQL 17 (raw SQL migrations, named Docker volume, AES-256-GCM encrypted `pg_dump` backups)
- **IoT & Real-Time:** ESP32 (RC522 RFID, 16×2 I2C LCD, buzzer, LittleFS offline queue), Eclipse Mosquitto (MQTT), WebSockets
- **Deployment & CI/CD:** Docker Compose, Nginx, Caddy v2, Cloudflare Tunnel (`cloudflared`), GitHub Actions + self-hosted runner

---

## Setup & Running

### Prerequisites

- **Docker** and **Docker Compose** (v2)
- **Node.js 22+** and **npm** (required for host development, running tests, and seed/utility scripts)
- **Bash** and **OpenSSL** (for generating secrets and Mosquitto credentials)

### 1. Initial Setup

```bash
# 1. Clone the repository
git clone <repo-url>
cd tala

# 2. Create the root environment file
cp .env.example .env
```

Open `.env` and replace the placeholder values:

| Variable(s) | How to set |
| :--- | :--- |
| `POSTGRES_PASSWORD` | Strong password for the PostgreSQL `tala` user |
| `JWT_SECRET`, `RFID_HMAC_SECRET`, `KIOSK_SECRET`, `BACKUP_ENCRYPTION_KEY` | Generate each with `openssl rand -hex 32` (64 hex chars). Keep `BACKUP_ENCRYPTION_KEY` backed up off-host; changing `RFID_HMAC_SECRET` later invalidates enrolled RFID cards. |
| `MQTT_USERNAME`, `MQTT_PASSWORD`, `KIOSK_MQTT_PASSWORD`, `KIOSK_ID` | Credentials for the backend and ESP32 kiosk(s) (use `KIOSK_IDS` for multiple kiosks). |
| `SEED_PASSWORD` | 8+ character password shared by synthetic demo accounts (`live:seed` / `db:seed`). |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `CUSTODIAN_EMAIL`, `CUSTODIAN_PASSWORD` | Used when bootstrapping clean production staff accounts (`live:seed:staff` / `db:seed:staff`). |
| `CORS_ORIGINS` | Allowed browser origins (default: `http://localhost:5173,http://localhost:8080`). |
| `TUNNEL_TOKEN` | Optional — only required if running the `tunnel` profile for Cloudflare Zero Trust HTTPS. |

Next, generate the Mosquitto broker password file and ACL, and create the host backup directory:

```bash
./broker/gen-passwd.sh
mkdir -p backups
```

*(Re-run `./broker/gen-passwd.sh && docker compose restart mosquitto` whenever you change MQTT credentials or kiosk IDs.)*

---

### 2. Option A — Run the Full Stack with Docker (Recommended)

This starts PostgreSQL 17, Eclipse Mosquitto, the Fastify backend (which runs database migrations automatically on startup), the React SPA, and the Caddy reverse proxy:

```bash
docker compose up -d --build
```

Once the containers are healthy:

- **Web App:** [http://localhost:8080](http://localhost:8080)
- **API Docs (Swagger):** [http://localhost:8080/api/docs](http://localhost:8080/api/docs)
- **Health Check:** [http://localhost:8080/api/health](http://localhost:8080/api/health)

#### Seed the Docker database

Install backend dependencies once, then run a seed script against the running `backend` container:

```bash
cd backend
npm install

# Demo data (all 4 roles, labs, workstations, schedules, sessions)
npm run live:seed

# Or: richer multi-week demo dataset
# npm run live:seed:rich

# Or: clean production bootstrap (creates first ADMIN & CUSTODIAN only, forced password change on login)
# npm run live:seed:staff
```

To wipe and re-seed demo data later, run `npm run live:fresh` (or `npm run live:fresh:rich`).

#### Optional: Enable Cloudflare Tunnel

```bash
docker compose --profile tunnel up -d --build
```

#### Stopping Docker services

```bash
docker compose down      # Stops containers; preserves PostgreSQL data volume
docker compose down -v   # Stops containers and deletes the database volume (destructive)
```

---

### 3. Option B — Local Development (Hot-Reload on Host)

For active development with Vite HMR and `tsx watch`:

```bash
# 1. Start PostgreSQL (bound to 127.0.0.1:5432) and Mosquitto (port 1883)
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d postgres mosquitto
```

> **Note:** If you already started the full Docker stack, stop the containerized backend first (`docker compose stop backend`). Only one backend instance may run at a time because the 1-minute attendance ticker, MQTT client ID, and WebSocket hub run in-process.

```bash
# 2. Create host-only backend overrides
cp backend/.env.example backend/.env
```

Edit `backend/.env` and replace `change-me` in `DATABASE_URL` (and `TEST_DATABASE_URL`) with your `POSTGRES_PASSWORD` from the root `.env`. Host npm scripts load root `.env` first and then apply `backend/.env` overrides.

```bash
# 3. Install backend dependencies, run migrations, and seed data
cd backend
npm install
npm run migrate
npm run db:seed          # or db:seed:rich / db:seed:staff

# 4. Start the backend dev server (http://localhost:3000)
npm run dev
```

In a second terminal, start the frontend dev server (proxies `/api` and WebSockets to `http://localhost:3000`):

```bash
cd frontend
npm install
npm run dev
```

Open [http://localhost:5173](http://localhost:5173).

---

## Testing & Verification

Backend tests run against a real PostgreSQL database and `TRUNCATE` all tables, so point `TEST_DATABASE_URL` in `backend/.env` at a dedicated throwaway database (`tala_test`):

```bash
# Create the throwaway test database once (with postgres running via docker-compose.dev.yml)
docker compose exec postgres createdb -U tala tala_test

# Backend lint, typecheck & tests
cd backend
npm run lint
npm run typecheck
npm test

# Frontend lint, unit tests & production build
cd frontend
npm run lint
npm test
npm run build

# Live IoT kiosk smoke check (stack running and seeded)
cd backend && npm run smoke:kiosk
```

---

## Deployment

- **Hosting option:** Self-hosted Ubuntu/WSL2 server running Docker Compose (`postgres`, `mosquitto`, `backend`, `web`, `proxy` Caddy, `tunnel` `cloudflared`) behind a Cloudflare Zero Trust Tunnel for free public HTTPS.
- **CI/CD pipeline:** GitHub Actions (`.github/workflows/ci-cd.yml`) runs backend and frontend lint, typecheck, and automated tests on every pull request to `main`. Merging to `main` triggers the self-hosted runner deploy job, which copies server-side secrets, rebuilds containers with `APP_VERSION=${{ github.sha }}`, applies idempotent migrations, and verifies `GET /api/health` returns the deployed commit SHA.
- **Backups:** Automated nightly (02:00 `Asia/Manila`) and pre-migration AES-256-GCM encrypted backups with documented restore procedure ([docs/BACKUP.md](docs/BACKUP.md)) and verified drill record ([docs/BACKUP_RESTORE_DRILL.md](docs/BACKUP_RESTORE_DRILL.md)).

---

## Demo accounts

Sample accounts created by `npm run db:seed` (synthetic `@tala.test` data only; all seeded accounts share `SEED_PASSWORD` configured in `.env` — never use real student accounts):

| Role | Email | Notes |
| :--- | :--- | :--- |
| `ADMIN` | `admin@tala.test` | System Health, Audit Log, Staff Accounts, Semesters, Backups |
| `CUSTODIAN` | `custodian@tala.test` | Live Map, Labs/Kiosks, Workstations, People, Bulk Enrollment, Schedules |
| `INSTRUCTOR` | `instructor@tala.test` | Live Seat Map, Anomaly Queue, Classes & Rosters, Attendance & Reports |
| `STUDENT` | `student1@tala.test` | Active Session, Live QR Scanner, Room Requests, Attendance History |

---

## Documentation

### Final Submission Set (`docs/`)
- **D1 — System Documentation:** `docs/01-system-documentation/` *(PDF & editable source)*
- **D2 — User Manual:** `docs/02-user-manual/` *(PDF & editable source)*
- **D3 — API Reference (OpenAPI 3):** `docs/03-api/openapi.yaml` & live `/api/docs`
- **D4 — Research Paper (IEEE Format):** `docs/04-paper/` *(PDF & editable source)*

### Technical & Operational Specs
- [docs/PRODUCT.md](docs/PRODUCT.md): project proposal and scope
- [docs/PRD.md](docs/PRD.md): functional and non-functional requirements (`FR-01`–`FR-14`, `NFR-01`–`NFR-04`)
- [docs/SPEC.md](docs/SPEC.md): state machine, schema, API/MQTT/WebSocket contracts, kiosk LCD states
- [docs/DESIGN.md](docs/DESIGN.md): Aether Desktop design tokens
- [docs/BACKUP.md](docs/BACKUP.md) & [docs/BACKUP_RESTORE_DRILL.md](docs/BACKUP_RESTORE_DRILL.md): backup/restore runbook and verified drill record

---

## License and credits

Tala is built exclusively with free and open-source software and hardware libraries:

| Component / Library | Purpose | License |
| :--- | :--- | :--- |
| [Fastify](https://fastify.dev/) (`@fastify/cors`, `@fastify/helmet`, `@fastify/jwt`, `@fastify/rate-limit`, `@fastify/websocket`) | Backend REST API & WebSocket server | MIT |
| [PostgreSQL 17](https://www.postgresql.org/) & [`pg`](https://node-postgres.com/) | Relational database & Node.js client | PostgreSQL License / MIT |
| [Eclipse Mosquitto](https://mosquitto.org/) & [`mqtt.js`](https://github.com/mqttjs/MQTT.js) | Local LAN MQTT broker & client | EPL-2.0 / EDL-1.0 & MIT |
| [`@node-rs/argon2`](https://github.com/napi-rs/node-rs) | Password hashing (Argon2id) | MIT |
| [`@sinclair/typebox`](https://github.com/sinclairzx81/typebox) & [`csv-parse`](https://csv.js.org/) | Runtime schema validation & CSV parsing | MIT |
| [React 19](https://react.dev/), [Vite](https://vite.dev/), [React Router](https://reactrouter.com/), [TanStack Query & Table](https://tanstack.com/) | Frontend SPA, routing, data fetching & tables | MIT |
| [Tailwind CSS v4](https://tailwindcss.com/), [shadcn/ui](https://ui.shadcn.com/), [Base UI](https://base-ui.com/), [Lucide Icons](https://lucide.dev/) | UI styling, accessible primitives & icons | MIT / ISC |
| [Leaflet](https://leafletjs.com/) & [OpenStreetMap](https://www.openstreetmap.org/copyright) | Interactive lab geofence map & tiles | BSD-2-Clause & ODbL |
| [`jsQR`](https://github.com/cozmo/jsQR), [`qrcode`](https://github.com/soldair/node-qrcode), [`qrcode.react`](https://github.com/zpao/qrcode.react), [`jsPDF`](https://github.com/parallax/jsPDF) | Live-camera QR decoding, QR rendering & PDF exports | Apache-2.0 / MIT / ISC |
| [Vitest](https://vitest.dev/), [ESLint](https://eslint.org/), [Oxlint](https://oxc.rs/) | Automated testing & linting | MIT |
| [Docker](https://www.docker.com/), [Caddy](https://caddyserver.com/), [Cloudflare Tunnel (`cloudflared`)](https://github.com/cloudflare/cloudflared) | Containerization, reverse proxy & HTTPS tunnel | Apache-2.0 |
| ESP32 Firmware (`Arduino-ESP32`, `MFRC522`, `PubSubClient`, `LiquidCrystal_I2C`, `ArduinoJson`) | RFID kiosk edge firmware | LGPL-2.1 / Unlicense / MIT |
