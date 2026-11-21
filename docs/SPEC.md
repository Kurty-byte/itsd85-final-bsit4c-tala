# Technical Specification (SPEC)

## 1. System Architecture & Data Flow
- **Local LAN path:** ESP32 $\leftrightarrow$ Eclipse Mosquitto (`:1883`) $\leftrightarrow$ Fastify `mqtt.js` Subscriber Plugin & `POST /api/v1/iot/telemetry` (`X-Kiosk-Secret`).
- **Public HTTPS path:** Student/Instructor Browsers $\leftrightarrow$ Cloudflare Tunnel (`cloudflared`) $\leftrightarrow$ Caddy v2 Reverse Proxy $\leftrightarrow$ React 19 Vite SPA & Fastify REST/WebSocket API.
- **Kiosk modes:** a kiosk is in `ATTENDANCE` mode (default) or `ENROLL` mode. The backend is the only authority on the mode: a custodian starts `ENROLL` from the web UI (Section 5, kiosk enrollment mode) and the kiosk returns to `ATTENDANCE` by itself. No button on the kiosk enters `ENROLL`.
- **Shared Layer:** Shared `attendance` module inside the single Fastify process handling MQTT live events, HTTP batch/simulation requests, HTTP session actions, and the 1-minute ticker through one interface (`tap`, `claimSeat`, `remoteTimeout`, `review`, `tick`).

## 2. Session & Workstation State Machine
- **Lifecycle States (`session_status`):** `PENDING_SEAT`, `OCCUPIED`, `AWAITING_TIMEOUT`, `COMPLETED`, `UNVERIFIED_EXIT`, `EXPIRED`.
- **Orthogonal Fields (independent of `status`):** `result` (`PRESENT` | `LATE` | `ABSENT`) is the attendance outcome, set at tap-in from the class start time (rule 12) and overridable by the instructor. `notes` (`TEXT[]`) holds informational tags (`CLOCK_SKEW`, `UNCLAIMED_SEAT_EXIT`) shown on the seat map and in the CSV, never queued for review. `review_status` (`NONE` | `PENDING_REVIEW` | `APPROVED` | `REJECTED`) becomes `PENDING_REVIEW` only when a session enters `UNVERIFIED_EXIT`. Status transitions never reset `result` or `notes`.
- **Scope:** laboratories have full CRUD (multi-lab). Only one ESP32 kiosk exists for now. A kiosk is a physical device with a fixed `kiosk_id` (its `DEVICE_ID`); the custodian assigns it to a laboratory in the web UI (`laboratories.kiosk_id`, nullable, unique), so one device can be moved between labs without reflashing.
- **Time zone:** All schedule math (`day_of_week`, `start_time`, `end_time`, the class day, the absence report `date`, CSV dates) uses the lab time zone from config `LAB_TZ` (default `Asia/Manila`). Timestamps are stored as `TIMESTAMPTZ`.
- **Transition Rules:**
  1. **Door RFID Tap (decision order):** After the duplicate check (rule 9) and the kiosk, account, role and card checks (rules 7 and 13), a student's tap is resolved in this order; the first match wins:
     1. The student has an `OCCUPIED` session: normal tap-out (rule 3), ack `CHECKED_OUT`.
     2. The student has an `AWAITING_TIMEOUT` session: the tap closes it (rule 6), ack `CHECKED_OUT`. The tap does nothing else, even if another class is running; the student taps again to check in.
     3. The student has a `PENDING_SEAT` session: within 10 minutes of `time_in` the tap re-confirms check-in (`ALREADY_CHECKED_IN`, idempotent no-op); after 10 minutes it is an unclaimed-seat exit (rule 4).
     4. The student's latest session today is `EXPIRED` and its class is still running or ended at most 30 minutes ago: unclaimed-seat exit (rule 4).
     5. Otherwise the tap is a tap-in. It matches the lab's class for today's `day_of_week` whose window runs from `start_time` − 15 minutes up to, but not including, `end_time`, and whose roster contains the student (rule 8). When several classes match, the later class wins. No class window at all: ack `NO_SCHEDULE` (LCD `NO CLASS NOW`). A window exists but the student is on none of those rosters: ack `NO_SCHEDULE` (LCD `NOT ON ROSTER`). A match creates a `PENDING_SEAT` session, ack `CHECKED_IN`.
  2. **Static PC QR Scan + GPS:** Transitions session from `PENDING_SEAT` to `OCCUPIED`, linking `workstation_id` and setting PC status to `OCCUPIED`. If GPS distance exceeds `geofence_radius_m`, the claim is blocked: `422 OUT_OF_GEOFENCE` (with `distance_m`), no session or PC change, and the attempt is logged as a `QR_CLAIM` telemetry row with `payload.outcome = 'BLOCKED'`. The student may retry while still in `PENDING_SEAT`.
  3. **Normal Door Tap-Out:** If session is in `OCCUPIED`, transitions to `COMPLETED`, sets `time_out`, and frees PC status to `AVAILABLE`.
  4. **Unclaimed Seat (10-min Rule):** A session that stays in `PENDING_SEAT` for more than 10 minutes without claiming a workstation is moved to `EXPIRED` by the 1-minute ticker. A later door tap that finds it (rule 1, steps 3 and 4) transitions it to `UNVERIFIED_EXIT` with `review_status = 'PENDING_REVIEW'`, adds `UNCLAIMED_SEAT_EXIT` to `notes`, sets `time_out`, and acks `CHECKED_OUT` (LCD `CHECKED OUT` / `NO PC CLAIMED`). A student whose seat expired and who wants to stay taps once more: that tap is a re-entry (rule 12).
  5. **Class `end_time` Ticker (1-min interval):** Automatically transitions active `OCCUPIED` sessions to `AWAITING_TIMEOUT` and immediately releases PC status to `AVAILABLE` for incoming classes.
  6. **30-Minute Grace Window:** Student can trigger Remote Time-Out (`PATCH /api/v1/attendance-sessions/{id}`) with GPS check to transition `AWAITING_TIMEOUT` to `COMPLETED`. If distance exceeds `geofence_radius_m` the request is blocked: `422 OUT_OF_GEOFENCE`, the session stays `AWAITING_TIMEOUT`, the student may retry inside the window, and the attempt is logged as a `REMOTE_TIMEOUT` telemetry row with `payload.outcome = 'BLOCKED'`. A door tap during the window also closes the session (`COMPLETED`, `time_out` = tap time, no GPS check; rule 1, step 2). If unclosed after 30 minutes, the 1-minute ticker transitions the session to `UNVERIFIED_EXIT` with `review_status = 'PENDING_REVIEW'`. Reminders are in-app only: `GET /api/v1/attendance-sessions` returns `grace_expires_at` (class `end_time` + 30 min) for `AWAITING_TIMEOUT` sessions and the student PWA shows the countdown; the backend sends no push, email or SMS.
  7. **Inactive Accounts, Non-Students & Laboratories:** A tap from a user with `is_active = FALSE` is rejected (`INVALID_CARD`, LCD `ACCOUNT INACTIVE`). A tap from a user whose `role` is not `STUDENT` is rejected (`INVALID_CARD`, LCD `NOT A STUDENT`); cards are bound to students only (Section 5). A tap on a `kiosk_id` that is unknown, not assigned to any laboratory, or belongs to a laboratory with `is_active = FALSE` is rejected (`NO_SCHEDULE`, LCD `UNKNOWN KIOSK` / `LAB INACTIVE`). No session is created in any of these cases; the tap is still logged in `telemetry_logs`.
  8. **Class Roster Check (required):** Every schedule must have a non-empty roster (`class_enrollments`); there are no open classes. A student who is not on the roster of any class running now is rejected as in rule 5 (`NO_SCHEDULE`, LCD `NOT ON ROSTER`): no session is created and the tap is still logged in `telemetry_logs`. Offline batch scans get the same check at upload time.
  9. **Tap Idempotency:** Every RFID tap is identified by `(kiosk_id, uid_hash, recorded_at_ms)`, where `uid_hash` is the HMAC-SHA256 hash of the normalized UID. A tap whose identity already exists in `telemetry_logs` is a duplicate delivery (an ack that arrived after the kiosk's 1.5 s timeout and was re-sent from the LittleFS queue, or an MQTT QoS 1 redelivery): it creates no session, changes no state, raises no flags, and returns the ack stored for the first delivery. The check and the session write happen in one database transaction. This is distinct from `ALREADY_CHECKED_IN`, which answers a genuinely new tap (different `recorded_at_ms`) made while still in `PENDING_SEAT`.
  10. **Device Clock Trust:** `recorded_at_ms` must be real Unix time. Firmware refuses to read cards until its first NTP sync (Section 6). As a backend safeguard, a live tap whose `recorded_at_ms` differs from server time by more than 5 minutes is processed with server time instead and tagged `CLOCK_SKEW` in `notes` (info only).
  11. **Failure Ack:** A tap that fails internally still returns an ack so the kiosk does not fall back to its offline queue for a tap the server already saw. Concurrent taps are made safe by database constraints (rule 9's unique index), not by in-process ordering.
  12. **Late & Absent Classification:** At tap-in, `result` is `PRESENT` if the tap is at or before the class `start_time` + 10 minutes, `LATE` up to `start_time` + 30 minutes, and `ABSENT` after that. An `ABSENT` tap still creates a normal session (the student can claim a PC and time out); the ack stays `CHECKED_IN` with `lcd_line_2` `LATE` or `MARKED ABSENT`. Repeat taps, claims and tap-outs never change `result`. **Re-entry:** a tap-in for a class in which the student already has a session today (after a tap-out, an unclaimed-seat exit or an expiry) creates a new session whose `result` is copied from the student's first session for that class that day, so a break never turns into `LATE` or `ABSENT`. The instructor may change `result` at any time (`set_result`); rejecting an `UNVERIFIED_EXIT` sets `result = 'ABSENT'`. Roster students with no session for the class day are absent in the absence report (Section 5) without any row.
  13. **Blocked Cards:** A tap from a user with `rfid_blocked_at` set is rejected like an inactive account: ack `INVALID_CARD`, LCD `CARD BLOCKED`, no session. The tap is still recorded in `telemetry_logs` (with `uid_hash` and the ack). Unlike unbinding, the card stays bound (it cannot be enrolled to someone else) and the user can still log in. The custodian unblocks it.
  14. **Offline Batch Taps (as-of processing):** A batch tap is evaluated against the state its session had at `recorded_at`, ignoring ticker transitions that happened later. A tap-out recorded before the grace window closed (class `end_time` + 30 min), for a session the ticker has since moved to `AWAITING_TIMEOUT` or `UNVERIFIED_EXIT`, completes it: `status = 'COMPLETED'`, `time_out = recorded_at`, and `review_status` goes back to `NONE`. If an instructor or custodian has already reviewed that session (`APPROVED` or `REJECTED`), the decision stands and only `time_out` is set. A tap recorded within 10 minutes of a tap-in whose session the ticker has since expired is a re-confirmation (`ALREADY_CHECKED_IN`, no-op). A tap-in recorded long ago creates its session with `time_in = recorded_at`; the next tick then applies rule 4 as usual.

## 3. PostgreSQL 17 Database Schema (DDL Specification)

```sql
CREATE TYPE user_role AS ENUM ('STUDENT', 'INSTRUCTOR', 'CUSTODIAN');
CREATE TYPE pc_status AS ENUM ('AVAILABLE', 'OCCUPIED', 'MAINTENANCE');
CREATE TYPE session_status AS ENUM ('PENDING_SEAT', 'OCCUPIED', 'AWAITING_TIMEOUT', 'COMPLETED', 'UNVERIFIED_EXIT', 'EXPIRED');
CREATE TYPE review_state AS ENUM ('NONE', 'PENDING_REVIEW', 'APPROVED', 'REJECTED');
CREATE TYPE attendance_result AS ENUM ('PRESENT', 'LATE', 'ABSENT');
CREATE TYPE telemetry_event AS ENUM ('LIVE_TAP', 'OFFLINE_BATCH', 'QR_CLAIM', 'REMOTE_TIMEOUT');

CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name VARCHAR(150) NOT NULL,
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role user_role NOT NULL DEFAULT 'STUDENT',
    student_id VARCHAR(50) UNIQUE,
    rfid_uid_hash VARCHAR(64) UNIQUE,
    rfid_blocked_at TIMESTAMPTZ,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX idx_users_rfid_uid_hash ON users(rfid_uid_hash);

CREATE TABLE laboratories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kiosk_id VARCHAR(50) UNIQUE, -- nullable: the kiosk assigned to this lab (at most one lab per kiosk)
    room_name VARCHAR(100) NOT NULL,
    location_lat NUMERIC(10, 8) NOT NULL,
    location_lng NUMERIC(11, 8) NOT NULL,
    geofence_radius_m NUMERIC(6, 2) NOT NULL DEFAULT 50.00 CHECK (geofence_radius_m BETWEEN 30 AND 50),
    is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE workstations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    lab_id UUID NOT NULL REFERENCES laboratories(id) ON DELETE CASCADE,
    pc_number INT NOT NULL,
    qr_token VARCHAR(64) UNIQUE NOT NULL,
    status pc_status NOT NULL DEFAULT 'AVAILABLE',
    UNIQUE(lab_id, pc_number)
);
CREATE UNIQUE INDEX idx_workstations_qr_token ON workstations(qr_token);

CREATE TABLE subjects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(50) NOT NULL,
    title VARCHAR(150) NOT NULL
);
CREATE UNIQUE INDEX idx_subjects_code ON subjects (lower(code));

CREATE TABLE sections ( -- a plain label list: holds no students and is not linked to subjects
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(50) NOT NULL
);
CREATE UNIQUE INDEX idx_sections_name ON sections (lower(name));

CREATE TABLE class_schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    instructor_id UUID NOT NULL REFERENCES users(id),
    lab_id UUID NOT NULL REFERENCES laboratories(id) ON DELETE CASCADE,
    subject_id UUID NOT NULL REFERENCES subjects(id),
    section_id UUID NOT NULL REFERENCES sections(id), -- for example 'BSIT 3A'
    day_of_week INT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
    start_time TIME NOT NULL,
    end_time TIME NOT NULL,
    CHECK (end_time > start_time)
);

CREATE TABLE class_enrollments (
    schedule_id UUID NOT NULL REFERENCES class_schedules(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id),
    enrolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (schedule_id, user_id)
);

CREATE TABLE attendance_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    schedule_id UUID NOT NULL REFERENCES class_schedules(id),
    workstation_id UUID REFERENCES workstations(id),
    time_in TIMESTAMPTZ NOT NULL,
    time_out TIMESTAMPTZ,
    claim_lat NUMERIC(10, 8),
    claim_lng NUMERIC(11, 8),
    timeout_lat NUMERIC(10, 8),
    timeout_lng NUMERIC(11, 8),
    status session_status NOT NULL DEFAULT 'PENDING_SEAT',
    result attendance_result NOT NULL,
    notes TEXT[] NOT NULL DEFAULT '{}',
    review_status review_state NOT NULL DEFAULT 'NONE'
);
-- One in-room session per student, and one OCCUPIED session per PC (two students racing for the same PC: one wins, one gets 409).
-- AWAITING_TIMEOUT is left out so a student can sit in back-to-back classes while the previous grace window is still open.
CREATE UNIQUE INDEX idx_sessions_one_in_room_per_user ON attendance_sessions(user_id) WHERE status IN ('PENDING_SEAT', 'OCCUPIED');
CREATE UNIQUE INDEX idx_sessions_one_occupied_per_pc ON attendance_sessions(workstation_id) WHERE status = 'OCCUPIED';

CREATE TABLE telemetry_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kiosk_id VARCHAR(50), -- the device id as sent; no FK because a kiosk can be reassigned or unassigned. NULL for QR_CLAIM / REMOTE_TIMEOUT in a lab with no kiosk
    lab_id UUID REFERENCES laboratories(id) ON DELETE SET NULL, -- the lab the kiosk was assigned to when the row was written (NULL for unknown kiosks)
    event_type telemetry_event NOT NULL,
    payload JSONB NOT NULL,
    distance_m NUMERIC(8, 2),
    uid_hash VARCHAR(64),
    ack JSONB,
    recorded_at TIMESTAMPTZ NOT NULL,
    ingested_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Tap idempotency (Section 2, rule 9). Taps only; QR_CLAIM and REMOTE_TIMEOUT rows have no uid_hash.
CREATE UNIQUE INDEX idx_telemetry_tap_identity ON telemetry_logs(kiosk_id, uid_hash, recorded_at) WHERE uid_hash IS NOT NULL;
```

## 4. Cryptographic & Geofence Specifications
- **Password Hashing:** Argon2id with random per-user salt. New passwords need at least 8 characters.
- **Authentication:** Login is by `email` and password (`POST /api/v1/auth/login` returns `{ "token", "user" }`); inactive users get `401`. Tokens are HS256 JWTs signed with `JWT_SECRET`, valid for 12 hours, sent as `Authorization: Bearer <token>`, with no refresh token. The WebSocket (`GET /api/v1/iot/live`) authenticates with `?token=<jwt>` because browsers cannot set headers on a WebSocket upgrade. While `must_change_password = TRUE`, every route except login and `POST /api/v1/auth/change-password` returns `403 PASSWORD_CHANGE_REQUIRED`. Login is rate limited to 10 requests per minute per IP.
- **RFID UID Hashing:** `HMAC-SHA256(normalized_uppercase_uid, RFID_HMAC_SECRET)` stored as a 64-character hex string in `users.rfid_uid_hash`.
- **Temporary Passwords:** Accounts created by a custodian receive a random temporary password, hashed like any other password, returned to the creator exactly once, with `must_change_password = TRUE` until the user sets their own via `POST /api/v1/auth/change-password`.
- **Raw UID Handling:** The raw RFID UID is never written to logs, `telemetry_logs.payload`, or any table. Backends log and store only `uid_hash`. The single exception is the transient enrollment `CARD_TAPPED` WebSocket event (Section 5), sent only to armed custodian sockets and never persisted.
- **Geodesic Distance Formula:** Haversine formula computing distance $d$ in meters between student $(\text{lat}, \text{lng})$ and laboratory $(\text{location\_lat}, \text{location\_lng})$. Blocks the QR claim or Remote Time-Out (`422 OUT_OF_GEOFENCE`) if $d > \text{geofence\_radius\_m}$ (default $50.00\text{ m}$, configurable between $30.00\text{ m}$ and $50.00\text{ m}$ per laboratory to account for indoor GPS drift).

## 5. MQTT Topic Contract & REST API Payloads
- **Error envelope:** Every non-2xx REST response is `{ "error": { "code": "OUT_OF_GEOFENCE", "message": "...", ...details } }`. Details such as `distance_m` or the CSV import `errors` list sit inside `error`.
- **Access scoping:** `STUDENT`: `GET /api/v1/attendance-sessions` always returns only their own sessions, whatever filters are sent; `claim_seat` and `remote_timeout` work only on their own session. `INSTRUCTOR`: reads sessions, `instructor_review` and `set_result` only for schedules they own. `CUSTODIAN`: reads all sessions and may `instructor_review` any session (for example when the instructor is away); no `set_result`. Acting outside one's scope returns `403 FORBIDDEN`. WebSocket events go unfiltered to every connected `INSTRUCTOR` and `CUSTODIAN` socket. The instructor seat map filters on the client: it shows only sessions whose `schedule_id` is the current class (`GET /api/v1/class-schedules?current=true`) and workstations of that class's lab. No current class means no map, only an empty state. This is a view rule, not a privacy boundary.
- **Topic segment:** `{kiosk_id}` is the device's own id (for example `kiosk-lab25`), resolved to a laboratory through `laboratories.kiosk_id`. A `/tap` message whose payload `kiosk_id` differs from the topic segment is rejected. Taps use MQTT QoS 1.
- **Broker security (production):** Mosquitto requires username/password with ACLs: a kiosk may publish only to its own `smartlab/kiosk/{kiosk_id}/tap` and `/enroll` and subscribe only to its own `/ack`, `/enroll-ack` and `/mode`; only the backend publishes to `/ack`, `/enroll-ack` and `/mode` and subscribes to `/tap` and `/enroll`. `allow_anonymous true` is for local development only.
- **`smartlab/kiosk/{kiosk_id}/tap`** JSON payload (13-digit Unix epoch milliseconds):
  `{ "kiosk_id": "kiosk-lab25", "rfid_uid": "04A1B2C3", "recorded_at_ms": 1763164800125 }`
- **`smartlab/kiosk/{kiosk_id}/ack`** JSON payload (a duplicate tap, rule 9, returns the stored ack unchanged):
  `{ "status": "CHECKED_IN" | "CHECKED_OUT" | "ALREADY_CHECKED_IN" | "INVALID_CARD" | "NO_SCHEDULE", "student_name": "Velasco, K.", "lcd_line_1": "CHECKED IN", "lcd_line_2": "SCAN PC QR CODE", "beep_pattern": "SHORT_DOUBLE" }`
- **`smartlab/kiosk/{kiosk_id}/mode`** (backend to kiosk, QoS 1, **retained**) tells the kiosk which mode to run: `{ "mode": "ENROLL" | "ATTENDANCE", "until_ms": 1763164860125 }`. `until_ms` is the 13-digit Unix time at which `ENROLL` ends and is present only for `ENROLL`. See "Kiosk enrollment mode" below.
- **`smartlab/kiosk/{kiosk_id}/enroll`** (kiosk to backend, QoS 1) carries a card read while in `ENROLL` mode, with the same payload shape as `/tap`: `{ "kiosk_id": "kiosk-lab25", "rfid_uid": "04A1B2C3", "recorded_at_ms": 1763164800125 }`. The payload `kiosk_id` must equal the topic segment. It never reaches `attendance.tap()`.
- **`smartlab/kiosk/{kiosk_id}/enroll-ack`** (backend to kiosk, QoS 1) answers each `/enroll` message: `{ "status": "UID_SENT" | "ALREADY_BOUND" | "NOT_LISTENING", "student_name": "Velasco, K." | null, "lcd_line_1": "CARD READ", "lcd_line_2": "CHECK SCREEN", "beep_pattern": "SHORT_DOUBLE" }`. It uses its own topic so it never mixes with the FIFO-matched `/ack` of pending taps.
- **`POST /api/v1/iot/telemetry`** Offline batch flush schema:
  `{ "kiosk_id": "kiosk-lab25", "is_offline_batch": true, "scans": [{ "rfid_uid": "04A1B2C3", "recorded_at_ms": 1763164800125 }] }`
  A malformed payload returns `400` and processes nothing. Otherwise the whole batch runs in one transaction: scans are sorted by `recorded_at_ms`, each is processed as of its own recorded time (rule 10's `CLOCK_SKEW` rewrite applies to live taps only) and logged as `OFFLINE_BATCH`. The response is `200` with `{ "results": [ack, ...] }`, one ack per scan in sorted order; a duplicate (rule 9) returns its stored ack. With `"is_offline_batch": false` the endpoint runs the live-tap path instead (`LIVE_TAP`, rule 10 applies) for simulation and CI; acks are returned in the response and not published to MQTT.
- **`PATCH /api/v1/attendance-sessions/{id}`** Action schemas:
  1. **Student QR Seat Claim:** `{ "action": "claim_seat", "qr_token": "pc-101-token-hash", "lat": 7.859612, "lng": 125.051522 }`
  2. **Student Remote Time-Out:** `{ "action": "remote_timeout", "lat": 7.859612, "lng": 125.051522 }`
  3. **Instructor Review (`UNVERIFIED_EXIT` only; owning `INSTRUCTOR` or any `CUSTODIAN`):** `{ "action": "instructor_review", "review_status": "APPROVED" | "REJECTED" }`. `REJECTED` also sets `result = 'ABSENT'`. There is no PC override.
  4. **Instructor Result Override:** `{ "action": "set_result", "result": "PRESENT" | "LATE" | "ABSENT" }` (owning `INSTRUCTOR` of the schedule).

  Action errors: an action whose required source status does not match (`claim_seat` needs `PENDING_SEAT`, `remote_timeout` needs `AWAITING_TIMEOUT`, `instructor_review` needs `UNVERIFIED_EXIT`) returns `409 INVALID_STATE`. `claim_seat` with an unknown `qr_token` returns `404 INVALID_QR`; with a PC that is `OCCUPIED` or `MAINTENANCE` (including losing a race to another student) it returns `409 WORKSTATION_UNAVAILABLE`.
- **`PATCH /api/v1/workstations/{id}`** Custodian maintenance/QR rotation/renumber schema:
  `{ "status": "AVAILABLE" | "MAINTENANCE", "regenerate_qr": false, "pc_number": 7 }` (all fields optional). Setting `MAINTENANCE` while the PC is `OCCUPIED` returns `409 WORKSTATION_IN_USE`.
- **`GET /api/v1/workstations`** (any authenticated role) returns `qr_token` only to `CUSTODIAN`: the token proves presence at the PC, so students and instructors never receive it. **`POST /api/v1/workstations`** `{ "lab_id": "uuid", "pc_number": 16 }` (QR token generated server-side). **`DELETE /api/v1/workstations/{id}`**.
- **`POST /api/v1/users/{id}/rfid`** Custodian card enrollment schema:
  `{ "rfid_uid": "04A1B2C3" }`. **`DELETE /api/v1/users/{id}/rfid`** unbinds the card. A card already bound to another user returns `409`. Binding a card to a user whose `role` is not `STUDENT` returns `422 NOT_A_STUDENT` (this also applies to `rfid_uid` in the users and import bodies). **`POST /api/v1/users/{id}/rfid/block`** sets `rfid_blocked_at` (lost card, rule 13); **`DELETE /api/v1/users/{id}/rfid/block`** clears it.
- **`POST /api/v1/users/{id}/reset-password`** (CUSTODIAN) forgotten-password flow: returns `{ "temporary_password": "..." }` once and sets `must_change_password = TRUE`. Students get it in person from the custodian; there is no self-service reset.
- **`GET /api/v1/laboratories/geofence`** (any authenticated role) returns the active laboratories' `{ id, room_name, location_lat, location_lng, geofence_radius_m }` so the student PWA can pre-check distance before a claim; `kiosk_id` is not included. **`GET /api/v1/auth/me`** (any authenticated role, allowed while `must_change_password` is set) returns the current user, to restore a session after a page reload.
- **Laboratories (CUSTODIAN):** `GET /api/v1/laboratories`, `POST /api/v1/laboratories`, `PATCH /api/v1/laboratories/{id}`, `DELETE /api/v1/laboratories/{id}`.
  `kiosk_id` is optional and may be `null`. Setting a `kiosk_id` already held by another laboratory moves the kiosk: it is cleared from the other lab in the same transaction. `GET` also returns `kiosk_last_seen_at` (the latest `LIVE_TAP` or `OFFLINE_BATCH` from the assigned kiosk, `null` if none; phone events do not count). `DELETE` returns `409 LAB_HAS_SCHEDULES` if the laboratory has class schedules, or `409 HAS_HISTORY` if any of its workstations is referenced by `attendance_sessions` (otherwise its workstations are removed with it); use `is_active = false` to retire a lab with history.
  Body: `{ "room_name": "CISC - Lab25", "kiosk_id": "kiosk-lab25", "location_lat": 7.8596, "location_lng": 125.0515, "geofence_radius_m": 50, "is_active": true }` (radius 30 to 50).
- **Class schedules (CUSTODIAN):** `GET/POST /api/v1/class-schedules`, `PATCH/DELETE /api/v1/class-schedules/{id}`.
  Body: `{ "lab_id", "instructor_id", "subject_id", "section_id", "day_of_week", "start_time", "end_time", "user_ids": ["uuid"] }`. `user_ids` is the roster and must hold at least one active student (`422` otherwise); the schedule and its roster are created in one transaction. Overlapping slots in the same lab and day return `422`. `section_id` is required (a missing one fails schema validation with `400`); an unknown `subject_id` or `section_id` returns `422 VALIDATION_ERROR`. Responses keep `subject_code` and `section` (the names) and add `subject_id`, `subject_title`, `section_id`. `day_of_week` follows PostgreSQL: 0 = Sunday. `GET` is also allowed for an `INSTRUCTOR`, limited to their own schedules (My Classes). `GET ?current=true` returns the schedules whose live-map window is open now in `LAB_TZ`: today's `day_of_week`, from `start_time` − 15 minutes up to `end_time` + 30 minutes (the tap-in window plus the Remote Time-Out grace window). Results are ordered by `start_time`, each with `phase` `OPEN` (before `start_time`), `RUNNING` or `GRACE` (after `end_time`). An `INSTRUCTOR` gets only their own; a `CUSTODIAN` gets all. The server decides "now", never the browser. `GET ?upcoming=true` returns the rest of today's own schedules that start later, for the empty state.
- **Subjects and sections (CUSTODIAN only, read and write):** `GET/POST /api/v1/subjects`, `PATCH/DELETE /api/v1/subjects/{id}`, `POST /api/v1/subjects/import`; the same set under `/api/v1/sections`. `GET` takes `limit`, `offset` and `q` (ILIKE on code and title, or name) and returns `{ items, total }` ordered by code or name; each item has `schedule_count`. Bodies: subject `{ "code", "title" }`, section `{ "name" }`; values are trimmed and unique case-insensitively (`409 SUBJECT_TAKEN` / `409 SECTION_TAKEN`). `DELETE` returns `409 IN_USE` while any schedule references the entry. Import CSV columns are `code,title` (subjects) or `name` (sections), with the same transport, 500-row cap, all-or-nothing rule and `IMPORT_INVALID` error shape as the student import; duplicates inside the file and against existing rows are row errors.
- **Absence report:** `GET /api/v1/class-schedules/{id}/absences?date=YYYY-MM-DD` (default today; `CUSTODIAN` or owning `INSTRUCTOR`) returns `{ "date": "...", "absent": [{ "user_id", "full_name", "student_id", "reason": "NO_TAP" | "ABSENT_RESULT" }] }`: roster students with no session that day (`NO_TAP`) plus students whose sessions that day are all `ABSENT` (`ABSENT_RESULT`, one row per student even with several re-entry sessions). An open class (empty roster) lists only `ABSENT_RESULT` rows. A `date` whose weekday (in `LAB_TZ`) is not the schedule's `day_of_week` returns `422`.
- **Class rosters:** `GET/PUT /api/v1/class-schedules/{id}/roster` with `{ "user_ids": ["uuid"] }`. Allowed for `CUSTODIAN`, or for the `INSTRUCTOR` who owns the schedule. Only active students. `PUT` with an empty `user_ids` returns `422`: a schedule always keeps at least one student.
- **Users (CUSTODIAN):** `GET/POST /api/v1/users`, `PATCH/DELETE /api/v1/users/{id}`. `GET` filters: `role`, `q` (name, email or student ID), `student_ids` (comma-separated student numbers, at most 200: used to paste a class list).
  Body: `{ "full_name", "email", "role": "STUDENT" | "INSTRUCTOR", "student_id", "rfid_uid", "is_active" }`. `POST` returns `{ "user": {...}, "temporary_password": "..." }` once. Responses never include `password_hash` or `rfid_uid_hash`; a user shows `has_rfid` instead. Custodian accounts cannot be edited, deleted, blocked or password-reset through these endpoints (`403`), so a custodian cannot lock themselves out.
- **`POST /api/v1/users/import`** Student CSV (`full_name,email,student_id[,rfid_uid]`; body as `text/csv` or JSON `{ "csv": "..." }`; at most 500 rows; `row` in errors counts the header as row 1), all-or-nothing: `201` with `{ "created": [{ "email", "temporary_password" }] }` (shown once) when every row is valid, otherwise `422` with `{ "error": { "code": "IMPORT_INVALID", "message": "...", "errors": [{ "row": 3, "field": "email", "message": "..." }] } }` and nothing imported.
- **`POST /api/v1/auth/change-password`** `{ "current_password", "new_password" }` (any authenticated role); clears `must_change_password`.
- **Deletes:** a workstation, schedule or user referenced by `attendance_sessions` returns `409 Conflict` (use `is_active = false` for users and laboratories).
- **`GET /api/v1/attendance-sessions`** also accepts `from` and `to` (ISO dates, inclusive) to filter by `time_in` (FR-08). `review_status` (`NONE`, `PENDING_REVIEW`, `APPROVED`, `REJECTED`), `status` (session states) and `result` (`PRESENT`, `LATE`, `ABSENT`) are multi-value: repeat the parameter (`status=OCCUPIED&status=PENDING_SEAT`); a single value also works. `has_workstation=true|false` keeps sessions with or without a claimed PC (equipment audit). All filters also apply to `export=csv`.
- **Sorting:** list endpoints take `sort` (a whitelisted key) and `order` (`asc` | `desc`); an unknown `sort` returns `400`. Rows with a null sort value come last in both directions and `id` breaks ties. Keys: sessions `time_in` (default, descending), `time_out`, `student`, `pc_number`, `subject`, `status`, `result`, `review_status`; users `full_name` (default), `email`, `student_id`, `is_active`; subjects and sections each field plus `schedule_count`; class schedules `day` (default: day then start time), `subject`, `instructor`. `GET /users` also takes `is_active=true|false`; `GET /class-schedules` takes `day_of_week` as a repeatable parameter.
- **Bulk actions (all-or-nothing):** `POST /api/v1/users/bulk` (`action` `activate` | `deactivate` | `delete`), `POST /api/v1/subjects/bulk`, `/sections/bulk` and `/class-schedules/bulk` (`action: "delete"`), all `CUSTODIAN`; `POST /api/v1/attendance-sessions/bulk` (`action` `set_result` + `result`, or `instructor_review` + `review_status`) with the same role rules as the single `PATCH` actions. Body `{ "action", "ids": [uuid] }`, 1 to 100 unique ids. One transaction: each id gets the same rules as its single call (custodian accounts, `409 IN_USE` / `HAS_HISTORY`, session ownership, `INVALID_STATE`). If any id fails nothing is changed and the response is `422` `{ "error": { "code": "BULK_FAILED", "message": "...", "errors": [{ "id", "code", "message" }] } }` listing every failing id. Success is `200` `{ "count": n }`. Live events for session changes go out only after commit.
- **Pagination:** List endpoints (`GET /api/v1/attendance-sessions`, `/users`, `/workstations`, `/class-schedules`) take `limit` (default 50, max 200) and `offset`, and return `{ "items": [...], "total": n }`. CSV export ignores pagination.
- **CSV export** (`export=csv`) columns: `student_id,full_name,date,time_in,time_out,pc_number,status,result,review_status,notes`. Dates and times are in `LAB_TZ`; `notes` are joined with `;`.
- **`GET /api/v1/iot/live`** WebSocket event envelope:
  `{ "event": "SESSION_UPDATED" | "WORKSTATION_UPDATED" | "CARD_TAPPED", "payload": { ... } }`. There is no separate anomaly or review event: the client builds the review queue from `SESSION_UPDATED` payloads with `review_status = 'PENDING_REVIEW'`.
- **Kiosk enrollment mode (CUSTODIAN sockets only):** Binding a card from a kiosk is a mode of that kiosk, started by the custodian:
  1. **Start:** the custodian picks a kiosk in the card-binding screen (a dropdown of the laboratories' assigned kiosks showing `room_name` and online status derived from `kiosk_last_seen_at`) and the socket sends `{ "event": "ENROLL_LISTEN", "payload": { "kiosk_id": "kiosk-lab25", "enabled": true } }`. The backend records the arming in memory (one armed socket per kiosk; arming a kiosk that another socket armed replaces that arming), sets `until_ms` = now + 60 s, and publishes the retained `/mode` message `{ "mode": "ENROLL", "until_ms": ... }`. An unknown `kiosk_id` (not assigned to any laboratory) is ignored.
  2. **Card read:** the kiosk publishes the card to `/enroll`. The backend does not create a session, does not write `telemetry_logs`, and does not persist the UID or its hash. If a custodian socket is armed for that kiosk it sends that socket `{ "event": "CARD_TAPPED", "payload": { "kiosk_id": "kiosk-lab25", "rfid_uid": "04A1B2C3", "recorded_at_ms": 1763164800125, "bound_to": null | { "id": "uuid", "full_name": "..." } } }` and answers on `/enroll-ack` with `UID_SENT` (`bound_to` is null) or `ALREADY_BOUND` (the card belongs to a user; `student_name` is set, LCD `ALREADY BOUND`). With no armed socket it answers `NOT_LISTENING` (LCD `NOT LISTENING`) and sends nothing. The kiosk stays in `ENROLL` until the mode ends, so the custodian can read another card after a rejected one.
  3. **Confirm:** the custodian binds the card with `POST /api/v1/users/{id}/rfid` as before. A successful bind ends the mode.
  4. **End:** the mode ends when the custodian sends `"enabled": false`, closes the page or socket, after 60 s, or after a successful bind. The backend then publishes the retained `/mode` message `{ "mode": "ATTENDANCE" }`. On startup the backend publishes `ATTENDANCE` for every kiosk assigned to a laboratory, so a restart never leaves a kiosk in `ENROLL`.
  5. **Class warning (UI only):** while `ENROLL` runs, the kiosk does not take attendance. If a class is running in that kiosk's lab now, the screen warns the custodian that arriving students cannot tap in until the mode ends; the backend does not block arming.
  Unarmed sockets never receive `CARD_TAPPED`, and the raw UID goes only to the armed socket. `CARD_TAPPED` is no longer emitted for `/tap` messages or offline batch taps. Manual UID entry (USB wedge or typing) is unchanged and involves no kiosk.

## 6. ESP32 Firmware & Offline Sync Protocol
- **Boot Sequence:** Connect Wi-Fi $\rightarrow$ Sync NTP (`pool.ntp.org`) to internal RTC (the reader does not read cards until the first successful sync) $\rightarrow$ Mount LittleFS $\rightarrow$ If `/offline_queue.jsonl` exists, `POST /api/v1/iot/telemetry` with `X-Kiosk-Secret` and delete file on `HTTP 200 OK` $\rightarrow$ Connect to Mosquitto broker.
- **Runtime Loop:** Read RC522 UID $\rightarrow$ Capture 13-digit `recorded_at_ms` $\rightarrow$ If MQTT connected, publish to `smartlab/kiosk/{kiosk_id}/tap` and await `/ack` without blocking the card reader (with $1.5\text{ s}$ timeout fallback to LittleFS; the queued line keeps the original `recorded_at_ms`, which makes the later batch flush idempotent) $\rightarrow$ If disconnected, append JSON line to `/offline_queue.jsonl` and display `"OFFLINE: SAVED"` on 16x2 I2C LCD.
- **Unsynced Clock:** Until the first NTP sync the kiosk ignores cards and signals `NO TIME` (long buzzer pattern, plus the LCD line once an LCD is installed). A Wi-Fi outage after a successful sync does not stop scanning: the software RTC keeps time and taps go to the offline queue.
- **Modes:** the kiosk runs `ATTENDANCE` by default and subscribes to its retained `/mode` topic after connecting to the broker. On `ENROLL` it shows `ENROLL MODE` with the seconds left until `until_ms`, publishes each card read to `/enroll` (no `recorded_at_ms` queueing, nothing is appended to `/offline_queue.jsonl`), and shows the `/enroll-ack` result. It returns to `ATTENDANCE` when a `/mode` message says so, when its NTP-synced clock passes `until_ms` (so a stale retained `ENROLL` after a restart is ignored), or when MQTT disconnects. There is no button to enter `ENROLL`. An optional cancel button may leave `ENROLL` locally; it cannot enter it and cannot affect `ATTENDANCE`.
- **Acknowledgment Feedback:** The buzzer sounds `beep_pattern` from the `/ack` (or, in `ENROLL`, `/enroll-ack`) message, not on publish. Set the MQTT client buffer to at least 512 bytes so the ack JSON is not truncated.
- **LCD screens (16x2 I2C; firmware, no server change):** Text longer than 16 characters scrolls as a marquee (it holds its start briefly, repeats after a gap, and a message that scrolls stays long enough to be read once); shorter text is static. Times are local lab time (`LAB_UTC_OFFSET_S`, default UTC+8) for display only; `recorded_at_ms` stays UTC.
  - **Idle:** line 1 `MON 20 NOV 08:04` (date and time, static); line 2 scrolls `TAP YOUR CARD TO CHECK IN OR OUT`. Problem states replace line 2 (or both lines): `SMARTLAB` / `CONNECTING` (Wi-Fi down), `SMARTLAB` / `SYNC TIME` (clock not synced), the clock line with `OFFLINE SAVED:n` or `OFFLINE MODE` (broker down, `n` taps in the offline queue), and `ENROLL MODE` / `TAP CARD  42s` in enrollment mode. Idle shows nothing about any student.
  - **After a tap (about 3 s):** a successful tap leads with `student_name` on line 1 and the outcome on line 2: `IN 08:04 SCAN PC`, `LATE 08:22`, `MARKED ABSENT`, `ALREADY IN`, `OUT 10:02` (a check-out that carries another reason, such as `NO PC CLAIMED`, shows that reason). The time is the kiosk clock at the moment the ack arrives. Every other ack (`INVALID_CARD`, `NO_SCHEDULE`, failures) shows the server's `lcd_line_1` and `lcd_line_2` unchanged. The firmware keys the success wording off the ack's `status` and `lcd_line_2`.
- **Identity & Credentials:** `DEVICE_ID` is the kiosk's own fixed id and never changes when the kiosk is moved to another laboratory (assignment is done by the custodian in the web UI). Broker credentials and ACLs are per device. Wi-Fi and broker credentials are kept out of source control.

## 7. Backend Testing
- Tests use Node's built-in runner (`node:test`, run with `tsx`) against a real PostgreSQL 17 test database (`TEST_DATABASE_URL`, truncated between tests, so never the dev database), because the unique indexes and row locks are the invariants. Test files run one at a time. Time-dependent rules use a fake `Clock` (`src/shared/clock.ts`). Tests go through module interfaces, except the pure decision function (`attendance/decide.ts`) and the MQTT message handler, which are tested directly.
