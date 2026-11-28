# Technical Specification (SPEC)

## 1. System Architecture & Data Flow
- **Local LAN path:** ESP32 $\leftrightarrow$ Eclipse Mosquitto (`:1883`) $\leftrightarrow$ Fastify `mqtt.js` Subscriber Plugin & `POST /api/v1/iot/telemetry` (`X-Kiosk-Secret`).
- **Public HTTPS path:** Student/Instructor/Custodian Browsers $\leftrightarrow$ Cloudflare Tunnel (`cloudflared`) $\leftrightarrow$ Caddy v2 Reverse Proxy $\leftrightarrow$ React 19 Vite SPA & Fastify REST/WebSocket API.
- **Kiosk modes:** a kiosk is in `ATTENDANCE` mode (default) or `ENROLL` mode. The backend is the only authority on the mode: a custodian starts `ENROLL` from the web UI (Section 5, kiosk enrollment mode) and the kiosk returns to `ATTENDANCE` by itself. No button on the kiosk enters `ENROLL`.
- **Shared Layer:** Shared `attendance` module inside the single Fastify process handling MQTT live events, HTTP batch/simulation requests, HTTP session actions (including manual fallbacks and PC reassignment), and the 1-minute ticker through one interface (`tap`, `claimSeat`, `remoteTimeout`, `manualCheckIn`, `manualSeat`, `manualCheckout`, `reassignPc`, `review`, `setResult`, `tick`).

## 2. Session & Workstation State Machine
- **Lifecycle States (`session_status`):** `PENDING_SEAT`, `OCCUPIED`, `AWAITING_TIMEOUT`, `COMPLETED`, `UNVERIFIED_EXIT`, `EXPIRED`.
- **Orthogonal Fields (independent of `status`):** `result` (`PRESENT` | `LATE` | `ABSENT`) is the attendance outcome, set at tap-in or manual check-in from the class start time (rule 12) and overridable by the instructor. `notes` (`TEXT[]`) holds informational and audit tags (`CLOCK_SKEW`, `UNCLAIMED_SEAT_EXIT`, `MANUAL_CHECKIN`, `MANUAL_SEAT`, `MANUAL_CHECKOUT`, `PC_REASSIGNED`) shown on the seat map and in the CSV, never queued for review. `review_status` (`NONE` | `PENDING_REVIEW` | `APPROVED` | `REJECTED`) becomes `PENDING_REVIEW` only when a session enters `UNVERIFIED_EXIT`. Status transitions never reset `result` or `notes`.
- **Scope:** laboratories have full CRUD and CSV import (multi-lab, case-insensitive unique `room_name`). Kiosks are physical devices registered in `kiosks` with an immutable hardware `kiosk_id` (their `DEVICE_ID`) and a custodian-editable friendly display `name` (e.g. `"Lab 1 – Entrance"`). Any ESP32 publishing an MQTT `/status` heartbeat is auto-registered in `kiosks` (default `name = kiosk_id`). At most one kiosk is assigned to a laboratory (`laboratories.kiosk_id`, nullable, unique, referencing `kiosks(kiosk_id)`), so devices can be moved between labs or kept unassigned as a desk enrollment reader without reflashing. Academic terms are tracked in `semesters` (exactly one active semester at any time); every `class_schedules` row belongs to a semester (`semester_id`), so moving to a new semester archives prior schedules without blocking room time slots or deleting attendance history.
- **Time zone:** All schedule math (`day_of_week`, `start_time`, `end_time`, the class day, the absence report `date`, CSV dates) uses the lab time zone from config `LAB_TZ` (default `Asia/Manila`). Timestamps are stored as `TIMESTAMPTZ`.
- **Transition Rules:**
  1. **Door RFID Tap (decision order):** After the duplicate check (rule 9) and the kiosk, account, role and card checks (rules 7 and 13), a student's tap is resolved in this order; the first match wins:
     1. The student has an `OCCUPIED` session: normal tap-out (rule 3), ack `CHECKED_OUT`.
     2. The student has an `AWAITING_TIMEOUT` session: the tap closes it (rule 6), ack `CHECKED_OUT`. The tap does nothing else, even if another class is running; the student taps again to check in.
     3. The student has a `PENDING_SEAT` session: within 10 minutes of `time_in` the tap re-confirms check-in (`ALREADY_CHECKED_IN`, idempotent no-op); after 10 minutes it is an unclaimed-seat exit (rule 4).
     4. The student's latest session today is `EXPIRED` and its class is still running or ended at most 30 minutes ago: unclaimed-seat exit (rule 4).
     5. Otherwise the tap is checked against the lab's **active-semester** classes (for offline batch taps, the semester active at `recorded_at`) for today's `day_of_week` whose window runs from `start_time` − 15 minutes up to, but not including, `end_time`, and whose roster contains the student (rule 8). When several classes match, the later class wins. A match creates a `PENDING_SEAT` session, ack `CHECKED_IN`. If no class matches, the tap is checked against an `APPROVED` **Room Use Request** for that lab and requester (rule 17). If neither matches: when a class window exists at this lab now but the student is on none of those rosters, ack `NO_SCHEDULE` (LCD `NOT ON ROSTER`); otherwise ack `NO_SCHEDULE` (LCD `NO CLASS NOW`).
  2. **Static PC QR Scan + GPS:** Transitions session from `PENDING_SEAT` to `OCCUPIED`, linking `workstation_id` and setting PC status to `OCCUPIED`. If GPS distance exceeds `geofence_radius_m`, the claim is blocked: `422 OUT_OF_GEOFENCE` (with `distance_m`), no session or PC change, and the attempt is logged as a `QR_CLAIM` telemetry row with `payload.outcome = 'BLOCKED'`. The student may retry while still in `PENDING_SEAT`.
  3. **Normal Door Tap-Out:** If session is in `OCCUPIED`, transitions to `COMPLETED`, sets `time_out`, and frees PC status to `AVAILABLE`.
  4. **Unclaimed Seat (10-min Rule):** A session that stays in `PENDING_SEAT` for more than 10 minutes without claiming a workstation is moved to `EXPIRED` by the 1-minute ticker. A later door tap that finds it (rule 1, steps 3 and 4) transitions it to `UNVERIFIED_EXIT` with `review_status = 'PENDING_REVIEW'`, adds `UNCLAIMED_SEAT_EXIT` to `notes`, sets `time_out`, and acks `CHECKED_OUT` (LCD `CHECKED OUT` / `NO PC CLAIMED`). A student whose seat expired and who wants to stay taps once more: that tap is a re-entry (rule 12).
  5. **Class `end_time` Ticker (1-min interval):** Automatically transitions active `OCCUPIED` sessions to `AWAITING_TIMEOUT` and immediately releases PC status to `AVAILABLE` for incoming classes.
  6. **30-Minute Grace Window:** Student can trigger Remote Time-Out (`PATCH /api/v1/attendance-sessions/{id}`) with GPS check to transition `AWAITING_TIMEOUT` to `COMPLETED`. If distance exceeds `geofence_radius_m` the request is blocked: `422 OUT_OF_GEOFENCE`, the session stays `AWAITING_TIMEOUT`, the student may retry inside the window, and the attempt is logged as a `REMOTE_TIMEOUT` telemetry row with `payload.outcome = 'BLOCKED'`. A door tap during the window also closes the session (`COMPLETED`, `time_out` = tap time, no GPS check; rule 1, step 2). If unclosed after 30 minutes, the 1-minute ticker transitions the session to `UNVERIFIED_EXIT` with `review_status = 'PENDING_REVIEW'`. Reminders are in-app only: `GET /api/v1/attendance-sessions` returns `grace_expires_at` (class `end_time` + 30 min) for `AWAITING_TIMEOUT` sessions and the student PWA shows the countdown; the backend sends no push, email or SMS.
  7. **Inactive Accounts, Roles & Laboratories:** A tap from a user with `is_active = FALSE` is rejected (`INVALID_CARD`, LCD `ACCOUNT INACTIVE`). A tap from a `CUSTODIAN` is rejected (`INVALID_CARD`, LCD `NOT PERMITTED`). An `INSTRUCTOR` tap is eligible **only** for an `APPROVED` Room Use Request where they are the requester (rule 17); otherwise it is rejected (`NO_SCHEDULE`, LCD `NO ROOM REQUEST`) and never creates a class `attendance_sessions` row. A tap on a `kiosk_id` that is unknown in `kiosks`, registered in `kiosks` but not assigned to any laboratory, or assigned to a laboratory with `is_active = FALSE` is rejected (`NO_SCHEDULE`, LCD `UNKNOWN KIOSK` / `UNASSIGNED KIOSK` / `LAB INACTIVE`). No session or room-use log is created in any of these cases; the tap is still logged in `telemetry_logs`.
  8. **Class Roster Check (required):** Every schedule must have a non-empty roster (`class_enrollments`); there are no open classes. A student who is not on the roster of any active-semester class running now is rejected as in rule 5 (`NO_SCHEDULE`, LCD `NOT ON ROSTER`): no session is created and the tap is still logged in `telemetry_logs`. Offline batch scans and manual check-ins get the same roster check.
  9. **Tap Idempotency:** Every RFID tap is identified by `(kiosk_id, uid_hash, recorded_at_ms)`, where `uid_hash` is the HMAC-SHA256 hash of the normalized UID. A tap whose identity already exists in `telemetry_logs` is a duplicate delivery (an ack that arrived after the kiosk's 1.5 s timeout and was re-sent from the LittleFS queue, or an MQTT QoS 1 redelivery): it creates no session, changes no state, raises no flags, and returns the ack stored for the first delivery. The check and the session write happen in one database transaction. This is distinct from `ALREADY_CHECKED_IN`, which answers a genuinely new tap (different `recorded_at_ms`) made while still in `PENDING_SEAT`.
  10. **Device Clock Trust:** `recorded_at_ms` must be real Unix time. Firmware refuses to read cards until its first NTP sync (Section 6). As a backend safeguard, a live tap whose `recorded_at_ms` differs from server time by more than 5 minutes is processed with server time instead and tagged `CLOCK_SKEW` in `notes` (info only).
  11. **Failure Ack:** A tap that fails internally still returns an ack so the kiosk does not fall back to its offline queue for a tap the server already saw. Concurrent taps are made safe by database constraints (rule 9's unique index), not by in-process ordering.
  12. **Late & Absent Classification:** At tap-in (or manual check-in), `result` is `PRESENT` if the check-in is at or before the class `start_time` + 10 minutes, `LATE` up to `start_time` + 30 minutes, and `ABSENT` after that. These thresholds are fixed globally. An `ABSENT` check-in still creates a normal session (the student can claim a PC and time out); the ack stays `CHECKED_IN` with `lcd_line_2` `LATE` or `MARKED ABSENT`. Repeat taps, claims, reassignments and tap-outs never change `result`. **Re-entry:** a tap-in (or manual check-in) for a class in which the student already has a session today (after a tap-out, an unclaimed-seat exit or an expiry) creates a new session whose `result` is copied from the student's first session for that class that day, so a break never turns into `LATE` or `ABSENT`. The instructor may change `result` at any time (`set_result`, including on archived-semester sessions); rejecting an `UNVERIFIED_EXIT` sets `result = 'ABSENT'`. Roster students with no session for the class day are absent in the absence report (Section 5) without any row.
  13. **Blocked Cards:** A tap from a user with `rfid_blocked_at` set is rejected like an inactive account: ack `INVALID_CARD`, LCD `CARD BLOCKED`, no session. The tap is still recorded in `telemetry_logs` (with `uid_hash` and the ack). Unlike unbinding, the card stays bound (it cannot be enrolled to someone else) and the user can still log in. The custodian unblocks it.
  14. **Offline Batch Taps (as-of processing):** A batch tap is evaluated against the state its session had at `recorded_at` (and the semester active at `recorded_at`, where `created_at <= recorded_at` and `ended_at IS NULL OR recorded_at < ended_at`), ignoring ticker transitions that happened later. A tap-out recorded before the grace window closed (class `end_time` + 30 min), for a session the ticker has since moved to `AWAITING_TIMEOUT` or `UNVERIFIED_EXIT`, completes it: `status = 'COMPLETED'`, `time_out = recorded_at`, and `review_status` goes back to `NONE`. If an instructor or custodian has already reviewed that session (`APPROVED` or `REJECTED`), the decision stands and only `time_out` is set. A tap recorded within 10 minutes of a tap-in whose session the ticker has since expired is a re-confirmation (`ALREADY_CHECKED_IN`, no-op). A tap-in recorded long ago creates its session with `time_in = recorded_at`; the next tick then applies rule 4 as usual.
  15. **Auditable Manual Fallbacks (Forgotten Card / Phone):** For active roster students when a card or phone is unavailable, the owning `INSTRUCTOR` or any `CUSTODIAN` may:
      - **Manual Check-In (`POST /api/v1/attendance-sessions/manual`):** Allowed only for an **active-semester** schedule (`409 SCHEDULE_ARCHIVED` otherwise), during the class's active window (`start_time` − 15 min up to `end_time` in `LAB_TZ`) on an active lab, when the student has no open `PENDING_SEAT` or `OCCUPIED` session. Applies rule 12 classification (and re-entry copy). Without `workstation_id`, opens `PENDING_SEAT` with `notes = ['MANUAL_CHECKIN']` (student can still scan QR). With an `AVAILABLE` `workstation_id` in that lab, locks the PC, sets it `OCCUPIED`, and opens `OCCUPIED` directly with `notes = ['MANUAL_CHECKIN', 'MANUAL_SEAT']`.
      - **Manual Seat (`manual_seat`):** Transitions `PENDING_SEAT` $\rightarrow$ `OCCUPIED` on an `AVAILABLE` PC in the session's lab and appends `MANUAL_SEAT` to `notes`.
      - **Manual Check-Out (`manual_checkout`):** Transitions `OCCUPIED` or `AWAITING_TIMEOUT` $\rightarrow$ `COMPLETED`, sets `time_out = NOW()`, releases the PC to `AVAILABLE` if `OCCUPIED`, and appends `MANUAL_CHECKOUT` to `notes`.
      All manual actions write a `MANUAL_OVERRIDE` row to `telemetry_logs` recording `actor_id`, `action`, `session_id`, and `workstation_id` (no GPS coordinates are fabricated).
  16. **Direct Mid-Class PC Reassignment (`reassign_pc`):** For an `OCCUPIED` session, the owning `INSTRUCTOR` or any `CUSTODIAN` may move the student to another `AVAILABLE` workstation in the same laboratory. Both workstation rows are locked in deterministic `id` order to prevent deadlocks. The old PC is released to `AVAILABLE` (or set to `MAINTENANCE` when `mark_previous_maintenance: true` is sent by a `CUSTODIAN`), the new PC becomes `OCCUPIED`, `attendance_sessions.workstation_id` is updated, `PC_REASSIGNED` is appended to `notes`, and a `PC_REASSIGNED` row is written to `telemetry_logs` containing `{ session_id, actor_id, from_workstation_id, to_workstation_id, previous_status }` so per-PC hardware accountability preserves the full usage trail.
  17. **Room Use Requests & Kiosk Entry/Exit Logging:**
      - **Eligibility & Slot Conflicts:** A `STUDENT` or `INSTRUCTOR` may request an active laboratory (`is_active = TRUE`) for a `(request_date, start_time, end_time)` slot in `LAB_TZ` that does not overlap any active-semester `class_schedules` row for that lab and `day_of_week`, nor any already-`APPROVED` `room_use_requests` row for that lab and date (`409 SLOT_CONFLICT`). Multiple pending requests may exist for the same slot; when a custodian approves one, the conflict check is re-run in a transaction and any overlapping pending requests (`PENDING_ENDORSEMENT` or `PENDING_CUSTODIAN_APPROVAL`) are automatically marked `REJECTED` with remark `"Slot approved for another request"`.
      - **Approval Lifecycle (`room_request_status`):** `INSTRUCTOR` requests start in `PENDING_CUSTODIAN_APPROVAL`. `STUDENT` requests require an active `INSTRUCTOR` as `endorser_id` and start in `PENDING_ENDORSEMENT`. An assigned instructor endorses (`PENDING_ENDORSEMENT` $\rightarrow$ `PENDING_CUSTODIAN_APPROVAL`, setting `endorsed_at`) or declines (`REJECTED`, requiring `endorser_remark`). A custodian approves (`PENDING_CUSTODIAN_APPROVAL` $\rightarrow$ `APPROVED`, recording `custodian_id`, `decided_at`, optional `custodian_remark`, and a unique `permission_code` as the authenticated digital stamp) or rejects (`REJECTED`, requiring `custodian_remark`). Both decline and rejection are terminal. The requester may cancel (`CANCELLED`, setting `cancelled_at`) from `PENDING_ENDORSEMENT`, `PENDING_CUSTODIAN_APPROVAL`, or `APPROVED` any time before `request_date + start_time` in `LAB_TZ` (`409 SLOT_ALREADY_STARTED` once the slot starts).
      - **Kiosk Unlock/Log Only:** During an `APPROVED` request's window (`start_time` − 15 min up to `end_time` on `request_date` in `LAB_TZ`), **only the requester** (with an active bound RFID card) can tap at that lab's kiosk to log room use: if an open `room_use_logs` row (`time_out IS NULL`) exists for `(request_id, user_id)`, the tap sets `time_out = tap_time` and acks `CHECKED_OUT` (LCD `ROOM USE OUT`); otherwise it inserts a `room_use_logs` row with `time_in = tap_time` and acks `CHECKED_IN` (LCD `ROOM USE IN` / `NO PC CLAIM`). No `attendance_sessions` row is created, no `PENDING_SEAT` state is entered, and no workstation QR claiming is performed. All taps obey standard tap idempotency (rule 9) and are recorded in `telemetry_logs`.

## 3. PostgreSQL 17 Database Schema (DDL Specification)

```sql
CREATE TYPE user_role AS ENUM ('STUDENT', 'INSTRUCTOR', 'CUSTODIAN', 'ADMIN');
CREATE TYPE pc_status AS ENUM ('AVAILABLE', 'OCCUPIED', 'MAINTENANCE');
CREATE TYPE session_status AS ENUM ('PENDING_SEAT', 'OCCUPIED', 'AWAITING_TIMEOUT', 'COMPLETED', 'UNVERIFIED_EXIT', 'EXPIRED');
CREATE TYPE review_state AS ENUM ('NONE', 'PENDING_REVIEW', 'APPROVED', 'REJECTED');
CREATE TYPE attendance_result AS ENUM ('PRESENT', 'LATE', 'ABSENT');
CREATE TYPE telemetry_event AS ENUM ('LIVE_TAP', 'OFFLINE_BATCH', 'QR_CLAIM', 'REMOTE_TIMEOUT', 'MANUAL_OVERRIDE', 'PC_REASSIGNED');
CREATE TYPE enrollment_batch_status AS ENUM ('ACTIVE', 'ARCHIVED');
CREATE TYPE room_request_status AS ENUM ('PENDING_ENDORSEMENT', 'PENDING_CUSTODIAN_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED');

CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    f_name VARCHAR(80) NOT NULL,
    m_name VARCHAR(80),
    l_name VARCHAR(80) NOT NULL,
    suffix VARCHAR(20),
    full_name VARCHAR(265) GENERATED ALWAYS AS (
        btrim(f_name)
        || CASE WHEN m_name IS NOT NULL AND btrim(m_name) <> '' THEN ' ' || upper(left(btrim(m_name), 1)) || '.' ELSE '' END
        || ' ' || btrim(l_name)
        || CASE WHEN suffix IS NOT NULL AND btrim(suffix) <> '' THEN ' ' || btrim(suffix) ELSE '' END
    ) STORED,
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

CREATE TABLE kiosks (
    kiosk_id VARCHAR(50) PRIMARY KEY, -- immutable hardware DEVICE_ID used in MQTT topics
    name VARCHAR(100) NOT NULL, -- custodian-editable friendly display label (defaults to kiosk_id on auto-registration)
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE laboratories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kiosk_id VARCHAR(50) UNIQUE REFERENCES kiosks(kiosk_id) ON DELETE SET NULL, -- nullable: at most one kiosk per lab and one lab per kiosk
    room_name VARCHAR(100) NOT NULL,
    location_lat NUMERIC(10, 8) NOT NULL,
    location_lng NUMERIC(11, 8) NOT NULL,
    geofence_radius_m NUMERIC(6, 2) NOT NULL DEFAULT 50.00 CHECK (geofence_radius_m BETWEEN 30 AND 150),
    is_active BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE UNIQUE INDEX idx_laboratories_room_name ON laboratories (lower(room_name));

CREATE TABLE workstations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    lab_id UUID NOT NULL REFERENCES laboratories(id) ON DELETE CASCADE,
    pc_number INT NOT NULL,
    qr_token VARCHAR(64) UNIQUE NOT NULL,
    status pc_status NOT NULL DEFAULT 'AVAILABLE',
    UNIQUE(lab_id, pc_number)
);
CREATE UNIQUE INDEX idx_workstations_qr_token ON workstations(qr_token);

CREATE TABLE semesters (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL, -- for example '2026-2027 · 1st Semester'
    is_active BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ended_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX idx_semesters_name ON semesters (lower(name));
CREATE UNIQUE INDEX idx_semesters_one_active ON semesters (is_active) WHERE is_active = TRUE;

CREATE TABLE subjects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(50) NOT NULL,
    title VARCHAR(150) NOT NULL
);
CREATE UNIQUE INDEX idx_subjects_code ON subjects (lower(code));

CREATE TABLE sections ( -- custodian-managed sections; students bind many-to-many via section_members (reset on semester rollover)
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(50) NOT NULL
);
CREATE UNIQUE INDEX idx_sections_name ON sections (lower(name));

CREATE TABLE section_members ( -- many-to-many: one student may belong to multiple sections (e.g. irregular students)
    section_id UUID NOT NULL REFERENCES sections(id) ON DELETE RESTRICT,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    bound_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (section_id, user_id)
);

CREATE TABLE class_schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    semester_id UUID NOT NULL REFERENCES semesters(id),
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

CREATE TABLE enrollment_batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(150) NOT NULL,
    created_by UUID NOT NULL REFERENCES users(id),
    status enrollment_batch_status NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE enrollment_batch_items (
    batch_id UUID NOT NULL REFERENCES enrollment_batches(id) ON DELETE CASCADE,
    position INT NOT NULL CHECK (position >= 1),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    was_created BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (batch_id, user_id),
    UNIQUE (batch_id, position)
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
    kiosk_id VARCHAR(50), -- the device id as sent; no FK because a kiosk can be reassigned or unassigned. NULL for phone/manual events in a lab with no kiosk
    lab_id UUID REFERENCES laboratories(id) ON DELETE SET NULL, -- the lab the kiosk was assigned to when the row was written (NULL for unknown kiosks)
    event_type telemetry_event NOT NULL,
    payload JSONB NOT NULL,
    distance_m NUMERIC(8, 2),
    uid_hash VARCHAR(64),
    ack JSONB,
    recorded_at TIMESTAMPTZ NOT NULL,
    ingested_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Tap idempotency (Section 2, rule 9). Taps only; non-tap rows have no uid_hash.
CREATE UNIQUE INDEX idx_telemetry_tap_identity ON telemetry_logs(kiosk_id, uid_hash, recorded_at) WHERE uid_hash IS NOT NULL;

CREATE TABLE room_use_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    permission_code VARCHAR(32) UNIQUE, -- generated on custodian approval (e.g. 'RUR-2026-0001')
    lab_id UUID NOT NULL REFERENCES laboratories(id) ON DELETE RESTRICT,
    requester_id UUID NOT NULL REFERENCES users(id),
    endorser_id UUID REFERENCES users(id), -- required when requester is STUDENT; NULL for INSTRUCTOR
    custodian_id UUID REFERENCES users(id), -- set on custodian approval/rejection (digital approval stamp)
    request_date DATE NOT NULL,
    start_time TIME NOT NULL,
    end_time TIME NOT NULL,
    purpose TEXT NOT NULL,
    status room_request_status NOT NULL,
    endorser_remark TEXT,
    custodian_remark TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    endorsed_at TIMESTAMPTZ,
    decided_at TIMESTAMPTZ,
    cancelled_at TIMESTAMPTZ,
    CHECK (end_time > start_time)
);
CREATE INDEX idx_room_use_requests_lab_date ON room_use_requests(lab_id, request_date, status);

CREATE TABLE room_use_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id UUID NOT NULL REFERENCES room_use_requests(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id),
    time_in TIMESTAMPTZ NOT NULL,
    time_out TIMESTAMPTZ
);
CREATE UNIQUE INDEX idx_room_use_logs_one_open ON room_use_logs(request_id, user_id) WHERE time_out IS NULL;
```

## 4. Cryptographic & Geofence Specifications
- **Password Hashing:** Argon2id with random per-user salt. New passwords need at least 8 characters.
- **Authentication:** Login is by `email` and password (`POST /api/v1/auth/login` returns `{ "token", "user" }`); inactive users get `401`. Tokens are HS256 JWTs signed with `JWT_SECRET`, valid for 12 hours, sent as `Authorization: Bearer <token>`, with no refresh token. The WebSocket (`GET /api/v1/iot/live`) authenticates with `?token=<jwt>` because browsers cannot set headers on a WebSocket upgrade. While `must_change_password = TRUE`, every route except login, `GET /api/v1/auth/me`, and `POST /api/v1/auth/change-password` returns `403 PASSWORD_CHANGE_REQUIRED`. Login is rate limited to 10 requests per minute per IP.
- **RFID UID Hashing:** `HMAC-SHA256(normalized_uppercase_uid, RFID_HMAC_SECRET)` stored as a 64-character hex string in `users.rfid_uid_hash`.
- **Temporary Passwords:** Accounts created by a custodian (single create, CSV import, or Match-or-Create enrollment batch) receive a random temporary password, hashed like any other password, returned to the creator exactly once, with `must_change_password = TRUE` until the user sets their own via `POST /api/v1/auth/change-password`.
- **Raw UID Handling:** The raw RFID UID is never written to logs, `telemetry_logs.payload`, or any table. Backends log and store only `uid_hash`. The single exception is the transient enrollment `CARD_TAPPED` WebSocket event (Section 5), sent only to armed custodian sockets and never persisted. In `BULK` auto-bind mode, even the raw UID does not need to be persisted on the client: the backend hashes and binds atomically and emits `ENROLLMENT_BOUND` without the raw UID.
- **Geodesic Distance Formula:** Haversine formula computing distance $d$ in meters between student $(\text{lat}, \text{lng})$ and laboratory $(\text{location\_lat}, \text{location\_lng})$. Blocks the QR claim or Remote Time-Out (`422 OUT_OF_GEOFENCE`) if $d > \text{geofence\_radius\_m}$ (default $50.00\text{ m}$, configurable between $30.00\text{ m}$ and $150.00\text{ m}$ per laboratory to account for indoor GPS drift).

## 5. MQTT Topic Contract & REST API Payloads
- **Error envelope:** Every non-2xx REST response is `{ "error": { "code": "OUT_OF_GEOFENCE", "message": "...", ...details } }`. Details such as `distance_m` or the CSV import `errors` list sit inside `error`.
- **Access scoping:** `STUDENT`: `GET /api/v1/attendance-sessions` always returns only their own sessions, whatever filters are sent; `claim_seat` and `remote_timeout` work only on their own session; never receives `qr_token`. `INSTRUCTOR`: reads sessions, performs manual fallbacks (`manual_checkin`, `manual_seat`, `manual_checkout`, `reassign_pc`), `instructor_review`, and `set_result` only for schedules they own (reviews and `set_result` remain allowed on archived-semester sessions); reads `GET /api/v1/semesters`; reads `GET /api/v1/students` and calls `POST /api/v1/students/resolve` to manage rosters on their own active-semester schedules; receives `qr_token` on `GET /api/v1/workstations` **only for laboratories where they own at least one schedule in the active semester** (to power on-screen "Show QR"). `CUSTODIAN`: reads all sessions, manages facilities/kiosks/semesters/accounts/sections/batches/cards, receives `qr_token` for all laboratories, and may perform `instructor_review`, manual fallbacks, and `reassign_pc` (including `mark_previous_maintenance`) for any lab; no `set_result`. Acting outside one's scope returns `403 FORBIDDEN`. WebSocket events (`SESSION_UPDATED`, `WORKSTATION_UPDATED`, `KIOSK_STATUS_UPDATED`) go to every connected `INSTRUCTOR` and `CUSTODIAN` socket. The instructor seat map filters on the client to the current active-semester class (`GET /api/v1/class-schedules?current=true`); the custodian Live Map shows the selected laboratory lab-wide.
- **Topic segment:** `{kiosk_id}` is the device's own immutable hardware id (for example `kiosk-lab25`), tracked in `kiosks` (with friendly display `name`) and optionally assigned to a laboratory through `laboratories.kiosk_id`. A `/tap`, `/enroll`, or `/status` message whose payload `kiosk_id` differs from the topic segment is rejected. Taps use MQTT QoS 1.
- **Broker security (production):** Mosquitto requires username/password with ACLs: a kiosk may publish only to its own `tala/kiosk/{kiosk_id}/tap`, `/enroll`, and `/status`, and subscribe only to its own `/ack`, `/enroll-ack`, and `/mode`; only the backend publishes to `/ack`, `/enroll-ack`, and `/mode` and subscribes to `/tap`, `/enroll`, and `/status`. `allow_anonymous true` is for local development only.
- **`tala/kiosk/{kiosk_id}/tap`** JSON payload (13-digit Unix epoch milliseconds):
  `{ "kiosk_id": "kiosk-lab25", "rfid_uid": "04A1B2C3", "recorded_at_ms": 1763164800125 }`
- **`tala/kiosk/{kiosk_id}/ack`** JSON payload (a duplicate tap, rule 9, returns the stored ack unchanged; `student_name` is formatted directly from `l_name` and `f_name` initial, e.g. `Dela Cruz, J.`):
  `{ "status": "CHECKED_IN" | "CHECKED_OUT" | "ALREADY_CHECKED_IN" | "INVALID_CARD" | "NO_SCHEDULE", "student_name": "Velasco, K.", "lcd_line_1": "CHECKED IN", "lcd_line_2": "SCAN PC QR CODE", "beep_pattern": "SHORT_DOUBLE" }`
- **`tala/kiosk/{kiosk_id}/status`** (kiosk to backend, QoS 1, **retained**, also configured as the kiosk's MQTT Last Will & Testament):
  - Online heartbeat (published on connect and every 60 s): `{ "kiosk_id": "kiosk-lab25", "online": true, "mode": "ATTENDANCE" | "ENROLL", "offline_queue_count": 0, "recorded_at_ms": 1763164800125 }`.
  - LWT offline payload: `{ "kiosk_id": "kiosk-lab25", "online": false }`.
  On any valid `/status` message, the backend auto-upserts `kiosks (kiosk_id, name)` (`ON CONFLICT DO NOTHING`, defaulting `name` to `kiosk_id`), caches each kiosk's live presence in memory, exposes `kiosk_name`, `kiosk_online`, `kiosk_offline_queue_count`, and `kiosk_last_seen_at` on `GET /api/v1/kiosks` and `GET /api/v1/laboratories`, and broadcasts `KIOSK_STATUS_UPDATED` (including `kiosk_name`) over WebSocket.
- **`tala/kiosk/{kiosk_id}/mode`** (backend to kiosk, QoS 1, **retained**) tells the kiosk which mode to run: `{ "mode": "ENROLL" | "ATTENDANCE", "until_ms": 1763164860125 }`. `until_ms` is the 13-digit Unix time at which `ENROLL` ends and is present only for `ENROLL`. See "Kiosk enrollment mode" below.
- **`tala/kiosk/{kiosk_id}/enroll`** (kiosk to backend, QoS 1) carries a card read while in `ENROLL` mode, with the same payload shape as `/tap`: `{ "kiosk_id": "kiosk-lab25", "rfid_uid": "04A1B2C3", "recorded_at_ms": 1763164800125 }`. The payload `kiosk_id` must equal the topic segment. It never reaches `attendance.tap()`.
- **`tala/kiosk/{kiosk_id}/enroll-ack`** (backend to kiosk, QoS 1) answers each `/enroll` message:
  `{ "status": "UID_SENT" | "BOUND" | "ALREADY_BOUND" | "CONFIRM_REPLACE" | "NOT_LISTENING", "student_name": "Velasco, K." | null, "lcd_line_1": "BOUND", "lcd_line_2": "Velasco, K.", "beep_pattern": "SHORT_DOUBLE" }`. It uses its own topic so it never mixes with the FIFO-matched `/ack` of pending taps.
- **`POST /api/v1/iot/telemetry`** Offline batch flush schema:
  `{ "kiosk_id": "kiosk-lab25", "is_offline_batch": true, "scans": [{ "rfid_uid": "04A1B2C3", "recorded_at_ms": 1763164800125 }] }`
  A malformed payload returns `400` and processes nothing. Otherwise the whole batch runs in one transaction: scans are sorted by `recorded_at_ms`, each is processed as of its own recorded time (rule 10's `CLOCK_SKEW` rewrite applies to live taps only) and logged as `OFFLINE_BATCH`. The response is `200` with `{ "results": [ack, ...] }`, one ack per scan in sorted order; a duplicate (rule 9) returns its stored ack. With `"is_offline_batch": false` the endpoint runs the live-tap path instead (`LIVE_TAP`, rule 10 applies) for simulation and CI; acks are returned in the response and not published to MQTT.
- **`POST /api/v1/attendance-sessions/manual`** (owning `INSTRUCTOR` or `CUSTODIAN`) 1-step Manual Check-In (rule 15):
  Body: `{ "schedule_id": "uuid", "user_id": "uuid", "workstation_id"?: "uuid" | null }`. Returns `201` with the created `SessionView`. Errors: `409 SCHEDULE_ARCHIVED`, `409 OUTSIDE_CLASS_WINDOW`, `409 LAB_INACTIVE`, `422 NOT_ON_ROSTER`, `409 ALREADY_IN_SESSION`, `409 WORKSTATION_UNAVAILABLE`.
- **`PATCH /api/v1/attendance-sessions/{id}`** Action schemas:
  1. **Student QR Seat Claim:** `{ "action": "claim_seat", "qr_token": "pc-101-token-hash", "lat": 7.859612, "lng": 125.051522 }`
  2. **Student Remote Time-Out:** `{ "action": "remote_timeout", "lat": 7.859612, "lng": 125.051522 }`
  3. **Instructor Review (`UNVERIFIED_EXIT` only; owning `INSTRUCTOR` or any `CUSTODIAN`, allowed on archived-semester sessions):** `{ "action": "instructor_review", "review_status": "APPROVED" | "REJECTED" }`. `REJECTED` also sets `result = 'ABSENT'`.
  4. **Instructor Result Override (allowed on archived-semester sessions):** `{ "action": "set_result", "result": "PRESENT" | "LATE" | "ABSENT" }` (owning `INSTRUCTOR` of the schedule).
  5. **Manual Seat Assignment (owning `INSTRUCTOR` or `CUSTODIAN`):** `{ "action": "manual_seat", "workstation_id": "uuid" }` (`PENDING_SEAT` $\rightarrow$ `OCCUPIED`, rule 15).
  6. **Manual Check-Out (owning `INSTRUCTOR` or `CUSTODIAN`):** `{ "action": "manual_checkout" }` (`OCCUPIED` | `AWAITING_TIMEOUT` $\rightarrow$ `COMPLETED`, rule 15).
  7. **Direct Mid-Class PC Reassignment (owning `INSTRUCTOR` or `CUSTODIAN`):** `{ "action": "reassign_pc", "workstation_id": "uuid", "mark_previous_maintenance"?: boolean }` (`OCCUPIED` $\rightarrow$ `OCCUPIED`, rule 16; `mark_previous_maintenance: true` is `CUSTODIAN`-only and returns `403 FORBIDDEN` for an instructor).

  Action errors: an action whose required source status does not match (`claim_seat` / `manual_seat` need `PENDING_SEAT`, `remote_timeout` needs `AWAITING_TIMEOUT`, `manual_checkout` needs `OCCUPIED` or `AWAITING_TIMEOUT`, `reassign_pc` needs `OCCUPIED`, `instructor_review` needs `UNVERIFIED_EXIT`) returns `409 INVALID_STATE`. `claim_seat` with an unknown `qr_token` returns `404 INVALID_QR`; any seat claim, manual seat, or reassignment targeting a PC that is `OCCUPIED`, `MAINTENANCE`, or outside the session's lab (including losing a race to another student) returns `409 WORKSTATION_UNAVAILABLE`.
- **`PATCH /api/v1/workstations/{id}`** Custodian maintenance/QR rotation/renumber schema:
  `{ "status": "AVAILABLE" | "MAINTENANCE", "regenerate_qr": false, "pc_number": 7 }` (all fields optional). Setting `MAINTENANCE` while the PC is `OCCUPIED` returns `409 WORKSTATION_IN_USE`. Rotating `qr_token` (`regenerate_qr: true`) emits `WORKSTATION_UPDATED` (without carrying `qr_token` in the broadcast) so connected Live Maps refetch the updated token.
- **`GET /api/v1/workstations`** (any authenticated role) returns `qr_token` to `CUSTODIAN` (all laboratories) and to `INSTRUCTOR` **only for laboratories where that instructor owns at least one schedule in the active semester** (to power on-screen "Show QR" on the Live Seat Map); `STUDENT` never receives `qr_token`. **`POST /api/v1/workstations`** `{ "lab_id": "uuid", "pc_number": 16 }` (QR token generated server-side). **`DELETE /api/v1/workstations/{id}`**. **`POST /api/v1/workstations/bulk-rotate`** (`CUSTODIAN`) accepts `{ "lab_id": "uuid", "workstation_ids"?: ["uuid"] }` (1–500 unique IDs; omitting `workstation_ids` rotates all workstations in `lab_id`), atomically rotates `qr_token`s in one transaction (failing all-or-nothing with `404 NOT_FOUND` if the lab or any ID in that lab is missing), emits `WORKSTATION_UPDATED` (`qr_rotated: true`) for each rotated PC, and returns `200 { "items": Workstation[], "rotated": n }`; active `OCCUPIED` sessions remain intact. Workstation sticker sheets are generated client-side as a downloadable PDF (`2.5" × 2.5"`, 3 × 4 per page, dashed cut guides, full `room_name`, `PC-XX`, high-ECC QR code, A4 / US Letter selector, `100% / Actual Size` calibration hint, All vs Selected PCs with range filter and `Available only` selector).
- **`POST /api/v1/users/{id}/rfid`** Custodian card enrollment schema:
  `{ "rfid_uid": "04A1B2C3" }`. **`DELETE /api/v1/users/{id}/rfid`** unbinds the card (also used by Bulk Enrollment's 1-click Undo). A card already bound to another user returns `409 CARD_TAKEN`. Cards may be bound to `STUDENT` or `INSTRUCTOR` accounts (instructor cards are used solely for approved Room Use Request kiosk entry/exit, rule 17; binding a card to a `CUSTODIAN` returns `422 NOT_PERMITTED`, and bulk student enrollment batches remain `STUDENT`-only). **`POST /api/v1/users/{id}/rfid/block`** sets `rfid_blocked_at` (lost card, rule 13); **`DELETE /api/v1/users/{id}/rfid/block`** clears it.
- **`POST /api/v1/users/{id}/reset-password`** (CUSTODIAN) forgotten-password flow: returns `{ "temporary_password": "..." }` once and sets `must_change_password = TRUE`. Students get it in person from the custodian; there is no self-service reset.
- **`GET /api/v1/laboratories/geofence`** (any authenticated role) returns the active laboratories' `{ id, room_name, location_lat, location_lng, geofence_radius_m }` so the student PWA can pre-check distance before a claim; `kiosk_id` is not included. **`GET /api/v1/auth/me`** (any authenticated role, allowed while `must_change_password` is set) returns the current user (including `f_name`, `m_name`, `l_name`, `suffix`, `full_name`), to restore a session after a page reload.
- **Kiosks (`CUSTODIAN`):** `GET /api/v1/kiosks`, `POST /api/v1/kiosks`, `PATCH /api/v1/kiosks/{kiosk_id}`, `DELETE /api/v1/kiosks/{kiosk_id}`.
  - `GET` lists every registered kiosk ordered by `lower(name), kiosk_id`, returning `{ kiosk_id, name, lab_id, room_name, online, offline_queue_count, last_seen_at, created_at, updated_at }`.
  - `POST` registers `{ "kiosk_id", "name"? }` (`kiosk_id` matches `^[A-Za-z0-9_-]+$`, `name` defaults to `kiosk_id`; `409 KIOSK_EXISTS` if already registered).
  - `PATCH` renames `{ "name" }` (1–100 chars, trimmed; hardware `kiosk_id` is immutable).
  - `DELETE` deletes an unassigned kiosk (`409 KIOSK_ASSIGNED` while assigned to a laboratory).
- **Laboratories (`CUSTODIAN`):** `GET /api/v1/laboratories`, `POST /api/v1/laboratories`, `PATCH /api/v1/laboratories/{id}`, `DELETE /api/v1/laboratories/{id}`, `POST /api/v1/laboratories/import`.
  `room_name` is trimmed and unique case-insensitively (`409 ROOM_NAME_TAKEN`). `kiosk_id` is optional and may be `null`; assigning a new `kiosk_id` not yet in `kiosks` auto-registers it (using optional `kiosk_name` or defaulting to `kiosk_id`) in the same transaction, and setting a `kiosk_id` already held by another laboratory moves the kiosk by clearing it from the other lab atomically. `GET` returns `kiosk_id`, `kiosk_name` (friendly display name from `kiosks`), `kiosk_online`, `kiosk_offline_queue_count`, and `kiosk_last_seen_at` (latest heartbeat, `LIVE_TAP`, or `OFFLINE_BATCH` timestamp, `null` if none; phone/manual events do not count). `DELETE` returns `409 LAB_HAS_SCHEDULES` if the laboratory has class schedules (active or archived), or `409 HAS_HISTORY` if any of its workstations is referenced by `attendance_sessions` (otherwise its workstations are removed with it); use `is_active = false` to retire a lab with history.
  Body: `{ "room_name": "CISC - Lab25", "kiosk_id": "kiosk-lab25", "kiosk_name"?: "Lab 25 – Entrance", "location_lat": 7.8596, "location_lng": 125.0515, "geofence_radius_m": 50, "is_active": true }` (radius `30` to `150`).
  - **`POST /api/v1/laboratories/import`** All-or-nothing CSV import (body `text/csv` or JSON `{ "csv": "..." }`, 500-row cap, `422 IMPORT_INVALID` with per-row errors). Columns: `Room Name` (required, unique case-insensitively in file and DB), `Latitude` (required, `-90..90`), `Longitude` (required, `-180..180`), `Geofence Radius (m)` (optional, default `50`, `30..150`), `Kiosk ID` (optional; auto-registers if new, **rejects row** if duplicated in file or already assigned to an existing lab — never steals), `Kiosk Name` (optional; sets display name when `Kiosk ID` is provided), `Active` (optional boolean, default `true`). Returns `201` `{ "created": [Laboratory, ...] }`.
- **Semesters (`GET` `CUSTODIAN` / `INSTRUCTOR` / `ADMIN`; `POST` `ADMIN`):**
  - `GET /api/v1/semesters` — returns `{ "items": [{ "id", "name", "is_active", "created_at", "ended_at", "schedule_count" }], "active_semester_id": "uuid" }`, ordered newest first.
  - `POST /api/v1/semesters/advance` (`ADMIN`) — Body `{ "name": "2026-2027 · 2nd Semester" }`. Runs in one transaction:
    1. Rejects with `409 ACTIVE_SESSIONS_EXIST` if any session currently has `status IN ('PENDING_SEAT', 'OCCUPIED', 'AWAITING_TIMEOUT')`.
    2. Rejects with `409 SEMESTER_TAKEN` if `lower(name)` already exists.
    3. Marks the current active semester `is_active = FALSE, ended_at = NOW()` and inserts the new semester with `is_active = TRUE`.
    4. Deletes all rows from `section_members` (unbinding all students from sections while preserving `sections` catalog labels and archived schedules).
    5. Archives all `ACTIVE` `enrollment_batches` (`status = 'ARCHIVED', updated_at = NOW()`).
    Returns `201` `{ "semester": {...}, "cleared_section_bindings": n, "archived_batches": m }`.
- **Class schedules (`CUSTODIAN`; `GET` also own-only `INSTRUCTOR`):** `GET/POST /api/v1/class-schedules`, `PATCH/DELETE /api/v1/class-schedules/{id}`.
  Body: `{ "lab_id", "instructor_id", "subject_id", "section_id", "day_of_week", "start_time", "end_time", "user_ids": ["uuid"] }`. `POST` always assigns the **active semester** (`semester_id`); overlap checks in the same lab and day are scoped to the active semester (`422 SCHEDULE_OVERLAP`). `user_ids` is the roster and must hold at least one active student (`422` otherwise); the schedule and its roster are created in one transaction. `PATCH` and `DELETE` reject archived-semester schedules with `409 SCHEDULE_ARCHIVED`. `section_id` is required (`400` if missing); unknown `subject_id` or `section_id` returns `422 VALIDATION_ERROR`. Responses include `semester_id`, `semester_name`, `subject_code`, `subject_id`, `subject_title`, `section`, and `section_id`. `day_of_week` follows PostgreSQL: 0 = Sunday. `GET` defaults to the active semester (optional `?semester_id={uuid}` or `?semester_id=all`); `INSTRUCTOR` gets only their own. `GET ?current=true` returns active-semester schedules whose live-map window is open now in `LAB_TZ` (`start_time` − 15 min to `end_time` + 30 min) with `phase` (`OPEN` | `RUNNING` | `GRACE`); `GET ?upcoming=true` returns the rest of today's active-semester schedules starting later.
- **Subjects and sections (`CUSTODIAN` only, read and write):** `GET/POST /api/v1/subjects`, `PATCH/DELETE /api/v1/subjects/{id}`, `POST /api/v1/subjects/import`; the same set under `/api/v1/sections`, plus **`GET/PUT /api/v1/sections/{id}/students`** (`CUSTODIAN`).
  `GET` takes `limit`, `offset` and `q` (ILIKE on code and title, or name) and returns `{ items, total }` ordered by code or name; each item includes `schedule_count` (active-semester schedules) and `total_schedule_count` (all semesters), and each section also includes `student_count` (bound active/all students in `section_members`). Bodies: subject `{ "code", "title" }`, section `{ "name" }`; values are trimmed and unique case-insensitively (`409 SUBJECT_TAKEN` / `409 SECTION_TAKEN`). `DELETE /api/v1/subjects/{id}` returns `409 IN_USE` while any schedule (active or archived) references it. `DELETE /api/v1/sections/{id}` returns `409 IN_USE` while any schedule (active or archived) OR any `section_members` row references it. `GET /api/v1/sections/{id}/students` lists bound students sorted by `(lower(l_name), lower(f_name), lower(coalesce(m_name, '')))`; `PUT /api/v1/sections/{id}/students` `{ "user_ids": ["uuid"] }` replaces the section's bindings (active students only; empty `[]` allowed to unbind all). Import CSV columns accept readable headers (`Subject Code, Subject Title` for subjects; `Section Name` for sections) as well as legacy `code,title` / `name`, with the same 500-row cap, all-or-nothing rule, and `IMPORT_INVALID` error shape.
- **Absence report:** `GET /api/v1/class-schedules/{id}/absences?date=YYYY-MM-DD` (default today; `CUSTODIAN` or owning `INSTRUCTOR`; works for both active and archived schedules) returns `{ "date": "...", "absent": [{ "user_id", "f_name", "m_name", "l_name", "suffix", "full_name", "student_id", "reason": "NO_TAP" | "ABSENT_RESULT" }] }`, ordered by `(lower(l_name), lower(f_name), lower(coalesce(m_name, '')))`: roster students with no session that day (`NO_TAP`) plus students whose sessions that day are all `ABSENT` (`ABSENT_RESULT`, one row per student even with several re-entry sessions). A `date` whose weekday (in `LAB_TZ`) is not the schedule's `day_of_week` returns `422`.
- **Attendance sheet:** `GET /api/v1/class-schedules/{id}/attendance-sheet` (`CUSTODIAN` or owning `INSTRUCTOR`; active and archived schedules) returns `{ "schedule": { subject_code, subject_title, section_name, semester_name, instructor_name, room_name, day_of_week, start_time, end_time }, "dates": ["YYYY-MM-DD", ...], "students": [{ user_id, student_id, f_name, m_name, l_name, suffix, "marks": { "<date>": "P" | "L" | "A" } }] }`. `dates` are the `LAB_TZ` days with at least one session of the class, ascending; `students` is the roster in `(l_name, f_name, m_name)` order; each mark is the best `result` that day (`PRESENT` > `LATE` > `ABSENT`) and `A` when there is no session. The frontend renders it client-side as the ISO form `CMU-F-1-ACA-002a` (paper picked at download: 8.5 × 13 in long bond with 44 students, or US Letter 8.5 × 11 in with 32 students, × 5 dates per page; each date is a merged header over a signature cell and a short legend cell holding `L` late or `A` absent, blank when present).
- **Room Use Requests (`STUDENT`, `INSTRUCTOR`, `CUSTODIAN`):**
  - `GET /api/v1/room-use-requests` — Scoped list (`STUDENT`: own requests; `INSTRUCTOR`: own requests + student requests assigned to them as `endorser_id`; `CUSTODIAN`: all requests). Filters: `status` (repeatable), `lab_id`, `from`, `to` (by `request_date`), `mine=true`, pagination `limit`/`offset`. Returns `{ "items": [...], "total": n }`.
  - `GET /api/v1/room-use-requests/{id}` — Accessible to the requester, assigned endorser, or `CUSTODIAN`. Returns full request details (requester, endorser, custodian digital stamp `{ custodian_id, custodian_name, decided_at, permission_code }`, step timestamps, remarks) and `logs` (`room_use_logs[]`) for rendering the printable/PDF permission slip.
  - `POST /api/v1/room-use-requests` (`STUDENT` or `INSTRUCTOR`) — Body: `{ "lab_id": "uuid", "request_date": "YYYY-MM-DD", "start_time": "HH:MM", "end_time": "HH:MM", "purpose": "...", "endorser_id"?: "uuid" }`. `endorser_id` is required for `STUDENT` (must be an active `INSTRUCTOR`, `422` otherwise) and ignored/null for `INSTRUCTOR`. Rejects inactive labs (`409 LAB_INACTIVE`) and slots overlapping any active-semester `class_schedules` or `APPROVED` `room_use_requests` (`409 SLOT_CONFLICT`). Returns `201`.
  - `POST /api/v1/room-use-requests/{id}/endorse` (assigned `INSTRUCTOR` only, while `PENDING_ENDORSEMENT`; `409 INVALID_STATE` otherwise) — Body: `{ "decision": "ENDORSE" | "DECLINE", "remark"?: string }` (`remark` required on `DECLINE`). Moves to `PENDING_CUSTODIAN_APPROVAL` or terminal `REJECTED`.
  - `POST /api/v1/room-use-requests/{id}/review` (`CUSTODIAN` only, while `PENDING_CUSTODIAN_APPROVAL`; `409 INVALID_STATE` otherwise) — Body: `{ "decision": "APPROVE" | "REJECT", "remark"?: string }` (`remark` required on `REJECT`). On `APPROVE`, re-verifies no schedule/approved conflict in one transaction (`409 SLOT_CONFLICT`), generates `permission_code`, records the custodian stamp (`custodian_id`, `decided_at`), and auto-rejects any overlapping pending requests for that lab/date/slot.
  - `POST /api/v1/room-use-requests/{id}/cancel` (requester only, from `PENDING_ENDORSEMENT`, `PENDING_CUSTODIAN_APPROVAL`, or `APPROVED`) — Transitions to `CANCELLED` any time before `request_date + start_time` in `LAB_TZ` (`409 SLOT_ALREADY_STARTED` once the slot starts).
- **Class rosters:** `GET/PUT /api/v1/class-schedules/{id}/roster` with `{ "user_ids": ["uuid"] }`. Allowed for `CUSTODIAN`, or for the `INSTRUCTOR` who owns the schedule. Only active students. `PUT` rejects archived-semester schedules (`409 SCHEDULE_ARCHIVED`) and rejects an empty `user_ids` (`422`: a schedule always keeps at least one student). `GET` returns members sorted by `(lower(l_name), lower(f_name), lower(coalesce(m_name, '')))` (works for archived schedules too).
- **Scoped Student Directory & Bulk Roster Resolution (`INSTRUCTOR` or `CUSTODIAN`):**
  - `GET /api/v1/students` takes `q` (matches `f_name`, `m_name`, `l_name`, `full_name`, `email`, or `student_id`), `student_ids` (comma-separated, at most 200), `section_id` (filters to active students bound to that section — used to auto-fill Add Schedule rosters as an editable snapshot), `limit` (default 50, max 200), and `offset`. Returns `{ items, total }` of active `STUDENT` rows sorted by `(lower(l_name), lower(f_name), lower(coalesce(m_name, '')))`, with minimal fields `{ id, f_name, m_name, l_name, suffix, full_name, student_id, email, sections: [{ id, name }] }` (no RFID or admin flags).
  - **`POST /api/v1/students/resolve`** — Body `{ "csv": "..." }` or `{ "identifiers": ["202600101", "student@university.edu"] }` (up to 500 entries; CSV accepts a 1-column `Student ID` / `Email` CSV or the standard student CSV with readable or snake_case headers). Resolves existing `STUDENT` accounts by `student_id` or `email` (case-insensitive) and returns `200` `{ "matched": [StudentDirectoryEntry, ...], "skipped_inactive": [{ "identifier", "user_id", "full_name", "student_id", "email" }], "failed_not_found": ["..."] }`. Used by Schedule Creation and Roster Drawer CSV/paste upload so the UI can merge matched students into the roster and display exact enrolled, skipped (already in class / inactive), and failed (student ID not found) counts plus itemized details.
- **Users (`CUSTODIAN`):** `GET/POST /api/v1/users`, `PATCH/DELETE /api/v1/users/{id}`. `GET` filters: `role`, `q` (matches `f_name`, `m_name`, `l_name`, `full_name`, `email`, or `student_id`), `has_rfid` (`true` | `false`), `section_id` (uuid), `student_ids` (comma-separated student numbers, at most 200).
  Body: `{ "f_name", "m_name"?: string | null, "l_name", "suffix"?: string | null, "email", "role": "STUDENT" | "INSTRUCTOR", "student_id", "rfid_uid", "section_ids"?: ["uuid"], "is_active" }`. `section_ids` is allowed for `STUDENT` only (`422 NOT_A_STUDENT` otherwise; changing role away from `STUDENT` while bound to sections returns `422 NOT_A_STUDENT`). `POST` returns `{ "user": {...}, "temporary_password": "..." }` once. Responses include `f_name`, `m_name`, `l_name`, `suffix`, generated `full_name`, and `sections: [{ id, name }]`; they never include `password_hash` or `rfid_uid_hash` (`has_rfid` instead). Custodian accounts cannot be edited, deleted, blocked or password-reset through these endpoints (`403`).
- **`POST /api/v1/users/import`** All-or-nothing CSV import for **Students** (`role: "STUDENT"`, default) or **Instructors** (`role: "INSTRUCTOR"`, passed via JSON `{ "csv", "role" }` or query `?role=INSTRUCTOR`; body as `text/csv` or JSON; 500-row cap; `row` in errors counts the header as row 1):
  - **`STUDENT` columns:** `First Name, Middle Name, Last Name, Suffix, Email, Student ID, Section, RFID UID` (`Middle Name`, `Suffix`, `Email`, `Section`, `RFID UID` optional). A blank or missing `Email` is generated as `s.<lastname>.<first-name initials><suffix>@tala.cisc.edu` (lowercase, accents stripped, only `a-z` kept; e.g. `Juan Dela Cruz Jr.` → `s.delacruz.jjr@tala.cisc.edu`). If the address is taken (in the database or earlier in the file) a number is appended (`s.cruz.j2@…`, `s.cruz.j3@…`). A name with no `a-z` letters left is a row error (`email`). The same rule applies to new accounts in enrollment batches, where a row with a blank `Email` matches existing students by `Student ID` only. `Section` accepts a single section name or `;`-separated list (e.g., `BSIT 3A; BSIT 2B`) matched case-insensitively against `sections`; any unknown section name is a row error (`422 IMPORT_INVALID`).
  - **`INSTRUCTOR` columns:** `First Name, Middle Name, Last Name, Suffix, Email` (`Middle Name`, `Suffix`, `Email` optional; a blank or missing `Email` is generated as `f.<first name>.<lastname>@tala.cisc.edu` with the same normalization and collision numbering as students, e.g. `Maria Clara Santos` → `f.mariaclara.santos@tala.cisc.edu`; `student_id`, `section`, `rfid_uid` not applicable).
  Returns `201` with `{ "created": [{ "id", "full_name", "student_id", "email", "temporary_password" }] }` (shown once) when every row is valid, otherwise `422` `{ "error": { "code": "IMPORT_INVALID", "message": "...", "errors": [{ "row": 3, "field": "email", "message": "..." }] } }` and nothing imported.
- **CSV Header Normalization & Downloadable Templates:** Every CSV import (Students, Bulk Enrollment, Instructors, Laboratories, Subjects, Sections, Schedule Roster) ships a downloadable template using plain, human-readable headers with fill-in hints (`*` marks a required column; `(...)` explains how to fill it, e.g. `Email (optional - leave blank to auto-generate)`, `Section (optional - separate several with ;)`) and 1 realistic example row. All backend CSV parsers (and the client-side preview) normalize headers (drop `*` markers and `(...)`/`[...]` hints, trim, lowercase, collapse spaces/hyphens into underscores) and accept both readable headers and legacy snake_case names (`First Name`/`first_name`/`f_name`, `Middle Name`/`middle_name`/`m_name`, `Last Name`/`last_name`/`l_name`, `Student ID`/`student_id`, `RFID UID`/`rfid_uid`, `Section`/`sections`, `Subject Code`/`code`, `Subject Title`/`title`, `Section Name`/`name`, `Room Name`/`room_name`, `Latitude`/`location_lat`, `Longitude`/`location_lng`, `Geofence Radius (m)`/`geofence_radius_m`, `Kiosk ID`/`kiosk_id`, `Kiosk Name`/`kiosk_name`, `Active`/`is_active`).
- **Bulk Student & Card Enrollment Batches (`CUSTODIAN`):**
  - `POST /api/v1/enrollment-batches` — JSON `{ "csv": "...", "name"?: "BSIT 3A Batch", "schedule_ids"?: ["uuid"] }` (same CSV columns, header normalization, optional `;`-separated `Section` column, and 500-row cap as Student `/users/import`; `schedule_ids` must belong to the active semester, `409 SCHEDULE_ARCHIVED` otherwise). Uses **Match-or-Create** in one transaction:
    - Each row is validated for `f_name`, `l_name`, `email`, `student_id`, and optional `m_name`, `suffix`, `section`, `rfid_uid`; duplicate `email`, `student_id`, or `rfid_uid` within the file and unknown section names are row errors.
    - Existing accounts are looked up by `email` or `student_id`: if a row matches a single existing `STUDENT`, that student is matched as-is without overwriting their profile/password (if the CSV provides a new `rfid_uid` for a matched student without a card, it binds after uniqueness check; if the CSV provides `Section` value(s), they are **added** to `section_members` with `ON CONFLICT DO NOTHING` without removing existing sections). If `email` and `student_id` match *different* existing users, or match a non-`STUDENT` account, it is a row error.
    - Any error rejects the entire upload with `422 IMPORT_INVALID` and changes nothing.
    - On success, creates new `STUDENT` accounts (one-time temporary passwords, `must_change_password = TRUE`), inserts `section_members` bindings, creates `enrollment_batches` and `enrollment_batch_items` preserving exact CSV row `position`, and if `schedule_ids` are supplied, enrolls all active batch students into those active-semester schedules (`ON CONFLICT DO NOTHING`).
    - Returns `201`: `{ "batch": { id, name, status, total_count, enrolled_count, created_at, updated_at }, "items": [...], "summary": { total, created_count, matched_count, already_has_rfid_count }, "created": [{ id, full_name, student_id, email, temporary_password }] }`.
  - `GET /api/v1/enrollment-batches` — Lists batches (`?status=ACTIVE|ARCHIVED`, pagination `limit`/`offset`) with live `total_count` and `enrolled_count` (derived from `users.rfid_uid_hash IS NOT NULL`).
  - `GET /api/v1/enrollment-batches/{id}` — Returns `{ batch, items }` with `items` ordered by `position ASC` (exact CSV order), joined with live student fields (`f_name`, `m_name`, `l_name`, `suffix`, `full_name`, `student_id`, `email`, `has_rfid`, `rfid_blocked_at`, `is_active`, `was_created`).
  - `PATCH /api/v1/enrollment-batches/{id}` — Updates `{ "name"?: string, "status"?: "ACTIVE" | "ARCHIVED" }`.
  - `DELETE /api/v1/enrollment-batches/{id}` — Deletes the batch metadata (keeps all student accounts and bound cards).
  - `POST /api/v1/enrollment-batches/{id}/enroll-schedules` — Body `{ "schedule_ids": ["uuid"] }` (active-semester schedules only; `409 SCHEDULE_ARCHIVED` otherwise): adds all active students in the batch to the chosen schedules (`ON CONFLICT DO NOTHING`) and returns `200` with exact enrollment counts and skipped details:
    `{ "enrolled_count": 25, "skipped_already_enrolled_count": 2, "skipped_inactive_count": 1, "schedule_count": 1, "details": { "skipped_already_enrolled": [{ "user_id", "full_name", "student_id", "schedule_id" }], "skipped_inactive": [{ "user_id", "full_name", "student_id" }] } }`.
- **`POST /api/v1/auth/change-password`** `{ "current_password", "new_password" }` (any authenticated role); clears `must_change_password` on first-login onboarding and is also exposed voluntarily via the **Account & Security** modal across all three portals (`CUSTODIAN`, `INSTRUCTOR`, `STUDENT`).
- **Deletes:** a workstation, schedule or user referenced by `attendance_sessions` returns `409 Conflict` (use `is_active = false` for users and laboratories; use semester rollover to archive schedules).
- **`GET /api/v1/attendance-sessions`** also accepts `semester_id` (`uuid` | `"all"`), `from` and `to` (ISO dates, inclusive) to filter by `time_in` (FR-08). Staff Attendance & Reports and PC Usage History pass the active `semester_id` by default (with a Semester dropdown to inspect past terms), while Student History (`?me=true`), Anomaly Review Queue (`review_status=PENDING_REVIEW`), and the per-PC "Who Used It Last?" Audit Drawer query all semesters by default (with optional `semester_id` filter) so pending reviews and hardware history are never hidden. `review_status` (`NONE`, `PENDING_REVIEW`, `APPROVED`, `REJECTED`), `status` (session states) and `result` (`PRESENT`, `LATE`, `ABSENT`) are multi-value: repeat the parameter (`status=OCCUPIED&status=PENDING_SEAT`); a single value also works. `has_workstation=true|false` keeps sessions with or without a claimed PC (equipment audit). All filters also apply to `export=csv`.
- **Sorting:** list endpoints take `sort` (a whitelisted key) and `order` (`asc` | `desc`); an unknown `sort` returns `400`. Rows with a null sort value come last in both directions and `id` breaks ties. Keys: sessions `time_in` (default, descending), `time_out`, `student` (`lower(u.l_name), lower(u.f_name), lower(coalesce(u.m_name, ''))`), `pc_number`, `subject`, `status`, `result`, `review_status`; users `full_name` (default: `lower(l_name), lower(f_name), lower(coalesce(m_name, ''))`), `email`, `student_id`, `is_active`; subjects and sections each field plus `schedule_count`; class schedules `day` (default: day then start time), `subject`, `instructor` (`lower(u.l_name), lower(u.f_name)`). `GET /users` also takes `is_active=true|false` and `has_rfid=true|false`; `GET /class-schedules` takes `day_of_week` as a repeatable parameter.
- **Bulk actions (all-or-nothing):** `POST /api/v1/users/bulk` (`action` `activate` | `deactivate` | `delete`), `POST /api/v1/subjects/bulk`, `/sections/bulk` and `/class-schedules/bulk` (`action: "delete"`), all `CUSTODIAN`; `POST /api/v1/attendance-sessions/bulk` (`action` `set_result` + `result`, or `instructor_review` + `review_status`) with the same role rules as the single `PATCH` actions. Body `{ "action", "ids": [uuid] }`, 1 to 100 unique ids. One transaction: each id gets the same rules as its single call (custodian accounts, `409 IN_USE` / `HAS_HISTORY`, session ownership, `INVALID_STATE`). If any id fails nothing is changed and the response is `422` `{ "error": { "code": "BULK_FAILED", "message": "...", "errors": [{ "id", "code", "message" }] } }` listing every failing id. Success is `200` `{ "count": n }`. Live events for session changes go out only after commit.
- **Pagination:** List endpoints (`GET /api/v1/attendance-sessions`, `/users`, `/students`, `/enrollment-batches`, `/workstations`, `/class-schedules`) take `limit` (default 50, max 200) and `offset`, and return `{ "items": [...], "total": n }`. CSV export ignores pagination.
- **CSV export** (`export=csv`) columns: `student_id,full_name,date,time_in,time_out,pc_number,status,result,review_status,notes`. Dates and times are in `LAB_TZ`; `notes` are joined with `;`. Ordered by `time_in`, then `(lower(l_name), lower(f_name))`.
- **`GET /api/v1/iot/live`** WebSocket event envelope:
  `{ "event": "SESSION_UPDATED" | "WORKSTATION_UPDATED" | "KIOSK_STATUS_UPDATED" | "CARD_TAPPED" | "ENROLLMENT_BOUND", "payload": { ... } }`. There is no separate anomaly or review event: the client builds the review queue from `SESSION_UPDATED` payloads with `review_status = 'PENDING_REVIEW'`. `CARD_TAPPED` and `ENROLLMENT_BOUND` go ONLY to the armed `CUSTODIAN` socket.
- **Kiosk enrollment mode (CUSTODIAN sockets only):** Binding a card from a kiosk is a mode of that kiosk, started by the custodian. Any registered kiosk in `kiosks` (whether assigned to a laboratory or an unassigned desk enrollment kiosk) may be armed. Two arming modes are supported:
  1. **Start / Target update:** the custodian picks a registered kiosk (showing its friendly `name`, assigned `room_name` or `Unassigned`, and live online status from `/status`) and the socket sends `{ "event": "ENROLL_LISTEN", "payload": { "kiosk_id": "kiosk-lab25", "enabled": true, "mode"?: "SINGLE" | "BULK", "target_user_id"?: "uuid", "replace"?: false } }`.
     - **`SINGLE` mode (default, single-student card modal):** arms for **60 s**; ends on `"enabled": false`, socket close, 60 s expiry, or after a successful bind via `POST /api/v1/users/{id}/rfid`.
     - **`BULK` mode (Bulk Enrollment workspace):** arms with a **3-minute (180 s) sliding inactivity timeout**; every card read or subsequent `ENROLL_LISTEN` target update resets the 180 s timer and republishes the retained `/mode` message with the refreshed `until_ms`. Does NOT disarm after a bind so the custodian can tap through an entire class continuously; ends on `"enabled": false`, socket close, or 180 s of inactivity.
     The backend records the arming in memory (one armed socket per kiosk; arming a kiosk that another socket armed replaces that arming) and publishes the retained `/mode` message `{ "mode": "ENROLL", "until_ms": ... }`. A `kiosk_id` not registered in `kiosks` is ignored.
  2. **Card read (`/enroll`):** the kiosk publishes the card to `/enroll`. The backend does not create a session, does not write `telemetry_logs`, and never logs or persists the raw UID. With no armed socket it answers `NOT_LISTENING` (LCD `NOT LISTENING`) and sends nothing.
     - In **`SINGLE` mode** (no `target_user_id`): forwards `{ "event": "CARD_TAPPED", "payload": { "kiosk_id", "rfid_uid", "recorded_at_ms", "bound_to": null | { "id", "full_name" } } }` to the armed socket and replies on `/enroll-ack` with `UID_SENT` or `ALREADY_BOUND` (`ALREADY BOUND` / owner short name, `TRIPLE` beep).
     - In **`BULK` auto-bind mode** (`target_user_id` set):
       - If the card is already bound to a different user: replies `ALREADY_BOUND` (`ALREADY BOUND` / owner short name, `TRIPLE` beep), sends `CARD_TAPPED` (`bound_to` set) to the armed socket, and does NOT advance.
       - If `target_user_id` already has a card bound and `replace` is not `true`: replies `CONFIRM_REPLACE` (`HAS CARD ALREADY` / `CONFIRM SCREEN`, `SHORT_SINGLE` beep) and sends `CARD_TAPPED` so the UI asks for explicit replacement confirmation.
       - Otherwise: atomically hashes and binds `rfid_uid_hash` to `target_user_id` (clearing `rfid_blocked_at`), resets the 180 s sliding timer, replies `BOUND` (`BOUND` / target short name, `SHORT_DOUBLE` beep), and sends `{ "event": "ENROLLMENT_BOUND", "payload": { "kiosk_id", "user_id", "full_name", "student_name" } }` to the armed socket so the UI immediately advances to the next Pending student and updates `ENROLL_LISTEN` with the next `target_user_id`.
  3. **End:** When `ENROLL` ends (manual stop, socket close, inactivity timeout, or single-mode bind), the backend publishes the retained `/mode` message `{ "mode": "ATTENDANCE" }`. On startup/broker connect, the backend publishes `ATTENDANCE` for every kiosk in `kiosks`, so a restart never leaves a kiosk in `ENROLL`.
  4. **Class warning (UI only):** while `ENROLL` runs, the kiosk does not take attendance. If the kiosk is assigned to a lab with a class running now, the screen warns the custodian that arriving students cannot tap in until the mode ends; the backend does not block arming. Unassigned desk kiosks show no class-interruption warning.
  Unarmed sockets never receive `CARD_TAPPED` or `ENROLLMENT_BOUND`, and `CARD_TAPPED` is never emitted for `/tap` messages or offline batch taps. Manual/USB-wedge UID entry is unchanged and works in both single and bulk enrollment without touching any kiosk.

## 6. ESP32 Firmware & Offline Sync Protocol
- **Boot Sequence:** Connect Wi-Fi $\rightarrow$ Sync NTP (`pool.ntp.org`) to internal RTC (the reader does not read cards until the first successful sync) $\rightarrow$ Mount LittleFS $\rightarrow$ If `/offline_queue.jsonl` exists, `POST /api/v1/iot/telemetry` with `X-Kiosk-Secret` and delete file on `HTTP 200 OK` $\rightarrow$ Connect to Mosquitto broker with Last Will & Testament (`tala/kiosk/{kiosk_id}/status`, retained, `{ "kiosk_id": "...", "online": false }`) $\rightarrow$ Publish online `/status` heartbeat (which auto-registers the kiosk in `kiosks` if new).
- **Runtime Loop:** Read RC522 UID $\rightarrow$ Capture 13-digit `recorded_at_ms` $\rightarrow$ If MQTT connected, publish to `tala/kiosk/{kiosk_id}/tap` and await `/ack` without blocking the card reader (with $1.5\text{ s}$ timeout fallback to LittleFS; the queued line keeps the original `recorded_at_ms`, which makes the later batch flush idempotent) $\rightarrow$ If disconnected, append JSON line to `/offline_queue.jsonl` and display `"OFFLINE: SAVED"` on 16x2 I2C LCD. Publish periodic `/status` heartbeat every 60 s while connected (including current `mode` and `offline_queue_count`).
- **Unsynced Clock:** Until the first NTP sync the kiosk ignores cards and signals `NO TIME` (long buzzer pattern, plus the LCD line once an LCD is installed). A Wi-Fi outage after a successful sync does not stop scanning: the software RTC keeps time and taps go to the offline queue.
- **Modes:** the kiosk runs `ATTENDANCE` by default and subscribes to its retained `/mode` topic after connecting to the broker. On `ENROLL` it shows `ENROLL MODE` with the seconds left until `until_ms`, publishes each card read to `/enroll` (no `recorded_at_ms` queueing, nothing is appended to `/offline_queue.jsonl`), and shows the `/enroll-ack` result (`BOUND`, `CARD READ`, `ALREADY BOUND`, `HAS CARD ALREADY`, `NOT LISTENING`). Receiving an updated `ENROLL` `/mode` message refreshes `until_ms` smoothly without interrupting scanning. It returns to `ATTENDANCE` when a `/mode` message says so, when its NTP-synced clock passes `until_ms` (so a stale retained `ENROLL` after a restart is ignored), or when MQTT disconnects. There is no button to enter `ENROLL`. An optional cancel button may leave `ENROLL` locally; it cannot enter it and cannot affect `ATTENDANCE`.
- **Acknowledgment Feedback:** The buzzer sounds `beep_pattern` from the `/ack` (or, in `ENROLL`, `/enroll-ack`) message, not on publish. Set the MQTT client buffer to at least 512 bytes so the ack JSON is not truncated.
- **Stronger Scan Debounce & Card-Resting Protection:** After a card UID is processed, the kiosk ignores repeat reads of that same UID for `SAME_CARD_COOLDOWN_MS = 4000` (4 seconds): repeat reads are dropped with no buzzer, no MQTT publish, and no offline queue write, and trigger a silent brief Green LED blink. A different card UID bypasses the cooldown and is processed immediately. The 4-second cooldown countdown starts only after the card has left the RC522 reader (card presence is tracked so a card left resting on the reader cannot retrigger when the timer expires).
- **Dual-LED Visual Indicators:** Two discrete status LEDs—Green (`PIN_LED_GREEN`, default GPIO 26) and Red (`PIN_LED_RED`, default GPIO 27), configurable in `config.h`—communicate kiosk state without relying on the buzzer:
  - **Ready / idle:** Green steady (or slow blink)
  - **Scan accepted** (`CHECKED_IN`, `CHECKED_OUT`, `UID_SENT`, `BOUND`): Green short flash with buzzer
  - **Scan denied / unregistered** (`INVALID_CARD`, `NO_SCHEDULE`, `ALREADY_BOUND`, `NOT_LISTENING`, errors): Red flash with distinct buzzer pattern
  - **Duplicate scan (cooldown):** Brief Green blink, no buzzer
  - **Offline / error** (Wi-Fi down, NTP unsynced, MQTT disconnected): Red steady or slow blink
- **LCD screens (16x2 I2C; firmware, no server change):** Text longer than 16 characters scrolls as a marquee (it holds its start briefly, repeats after a gap, and a message that scrolls stays long enough to be read once); shorter text is static. Times are local lab time (`LAB_UTC_OFFSET_S`, default UTC+8) for display only; `recorded_at_ms` stays UTC.
  - **Idle:** line 1 `MON 20 NOV 08:04` (date and time, static); line 2 scrolls `TAP YOUR CARD TO CHECK IN OR OUT`. Problem states replace line 2 (or both lines): `TALA` / `CONNECTING` (Wi-Fi down), `TALA` / `SYNC TIME` (clock not synced), the clock line with `OFFLINE SAVED:n` or `OFFLINE MODE` (broker down, `n` taps in the offline queue), and `ENROLL MODE` / `TAP CARD  42s` in enrollment mode. Idle shows nothing about any student.
  - **After a tap (about 3 s):** a successful tap leads with `student_name` (`l_name, F.`) on line 1 and the outcome on line 2: `IN 08:04 SCAN PC`, `LATE 08:22`, `MARKED ABSENT`, `ALREADY IN`, `OUT 10:02` (a check-out that carries another reason, such as `NO PC CLAIMED`, shows that reason). The time is the kiosk clock at the moment the ack arrives. Every other ack (`INVALID_CARD`, `NO_SCHEDULE`, failures) and `/enroll-ack` replies show the server's `lcd_line_1` and `lcd_line_2` unchanged. The firmware keys the success wording off the ack's `status` and `lcd_line_2`.
- **Identity & Credentials:** `DEVICE_ID` is the kiosk's own fixed hardware id and never changes when the kiosk is renamed (`kiosks.name`) or moved to another laboratory (`laboratories.kiosk_id`) in the web UI. Broker credentials and ACLs are per device. Wi-Fi and broker credentials are kept out of source control.

## 7. Backend Testing
- Tests use Node's built-in runner (`node:test`, run with `tsx`) against a real PostgreSQL 17 test database (`TEST_DATABASE_URL`, truncated between tests, so never the dev database), because the unique indexes and row locks are the invariants. Test files run one at a time. Time-dependent rules use a fake `Clock` (`src/shared/clock.ts`). Tests go through module interfaces, except the pure decision function (`attendance/decide.ts`) and the MQTT message handlers, which are tested directly.

## 8. Admin Role, Append-Only Audit Log & System Health
- **Role & Isolation:** `ADMIN` is a fourth `user_role` enum value. `ADMIN` manages `ADMIN` and `CUSTODIAN` accounts via `/api/v1/users` (scope enforced inside `src/identity/users.ts`: `CUSTODIAN` manages `STUDENT`/`INSTRUCTOR`; `ADMIN` manages `ADMIN`/`CUSTODIAN`; staff roles are immutable; self-deactivation/deletion returns `409 SELF_LOCKOUT`; deactivating/deleting the last active admin returns `409 LAST_ADMIN`; deleting an `ADMIN`/`CUSTODIAN` with rows in `audit_logs` returns `409 HAS_HISTORY`), owns `POST /api/v1/semesters/advance`, and reads `/api/v1/admin/*`. `ADMIN` receives `403 FORBIDDEN` on all attendance, workstation, laboratory, schedule, roster, student-directory, room-use-request, and WebSocket (`/api/v1/iot/live`) endpoints.
- **Audit Log (`audit_logs`, migration `0009_admin_role_audit.sql`):** Append-only table (`BEFORE UPDATE OR DELETE` trigger raises `insufficient_privilege`); no FK on `actor_id` or `target_id` so audit history survives account deletion. Every audited write calls `recordAudit(c, who, entry)` inside the same PostgreSQL transaction as its mutation. Student actors are skipped; failed logins are recorded with `actor_id = NULL` (never storing the typed email).
  - **RA 10173 No-Student-PII Rule:** Students appear in `audit_logs` strictly by internal `users.id` UUID (`target_label = NULL`, `details` holds changed field names or UUIDs only — note `details.student_id` on `SESSION_REVIEWED` / `RESULT_OVERRIDDEN` holds the `users.id` UUID, never the school `student_id`, name, or email). Raw RFID UIDs, password hashes, QR tokens, room-request `purpose` text, and IP addresses/user-agents are never stored.
  - **Action Vocabulary (`AUDIT_ACTIONS`):** `LOGIN_SUCCEEDED`, `LOGIN_FAILED`, `PASSWORD_CHANGED`, `PASSWORD_RESET`, `USER_CREATED`, `USER_UPDATED`, `USER_ACTIVATED`, `USER_DEACTIVATED`, `USER_DELETED`, `USERS_IMPORTED`, `RFID_BOUND`, `RFID_UNBOUND`, `RFID_BLOCKED`, `RFID_UNBLOCKED`, `BATCH_CREATED`, `BATCH_UPDATED`, `BATCH_DELETED`, `BATCH_SCHEDULES_ENROLLED`, `KIOSK_CREATED`, `KIOSK_RENAMED`, `KIOSK_DELETED`, `LAB_CREATED`, `LAB_UPDATED`, `LAB_DELETED`, `LABS_IMPORTED`, `WORKSTATION_CREATED`, `WORKSTATION_UPDATED`, `WORKSTATION_DELETED`, `QR_ROTATED`, `SEMESTER_ADVANCED`, `SCHEDULE_CREATED`, `SCHEDULE_UPDATED`, `SCHEDULE_DELETED`, `ROSTER_REPLACED`, `SUBJECT_CREATED`, `SUBJECT_UPDATED`, `SUBJECT_DELETED`, `SUBJECTS_IMPORTED`, `SECTION_CREATED`, `SECTION_UPDATED`, `SECTION_DELETED`, `SECTIONS_IMPORTED`, `SECTION_MEMBERS_REPLACED`, `ROOM_REQUEST_CREATED`, `ROOM_REQUEST_ENDORSED`, `ROOM_REQUEST_REVIEWED`, `ROOM_REQUEST_CANCELLED`, `SESSION_REVIEWED`, `RESULT_OVERRIDDEN`, `BACKUP_CREATED`, `BACKUP_DOWNLOADED`, `RESTORE_PERFORMED` (target type `backup`, `target_id` = file name).
- **Admin Endpoints (`ADMIN` only):**
  - `GET /api/v1/admin/audit-logs` — Query `actor_id`, repeatable `action`, `target_type`, `target_id`, `from`, `to`, `limit` (1–200, default 50), `offset`, `export=csv`. Returns `{ items, total }` or `tala-audit-log-<YYYY-MM-DD>.csv` (capped at 50,000 rows).
  - `GET /api/v1/admin/audit-logs/actors` — Distinct non-null staff actors present in `audit_logs` (`{ items: [{ actor_id, full_name, role }] }`).
  - `GET /api/v1/admin/system` — `{ commit, node_env, started_at, uptime_s, db: { up, latency_ms }, mqtt: { connected }, ticker: { last_run_at, stale }, websocket: { clients }, kiosks: [{ kiosk_id, name, room_name, online, offline_queue_count, last_seen_at }] }`. `ticker.stale` is `true` before the first tick or when `now - last_run_at > 120s`. Also returns `backup`: `{ enabled: false }` when no key is set, else `{ enabled: true, last_success_at, last_attempt_ok, stale }` (`stale` when there is no backup or the newest is older than 26 h).
- **Future Work (Deferred):** IP/user-agent logging, configurable late/absent/grace thresholds, automated audit retention/purge policies, and restricting LAN port 3000 exclusively to kiosks.

## 9. Database Backup & Restore
Operator guide: [BACKUP.md](BACKUP.md). Code: `src/backup/` (module), `src/adapters/backup-scheduler/` (nightly), `src/backup/cli.ts`, `src/backup/restore.ts`.
- **What:** `pg_dump --format=custom` (client 17, PGDG repo in the backend image) of the whole database, streamed through AES-256-GCM into `BACKUP_DIR` (container `/app/backups`, bind-mounted from `./backups`). File name `tala-YYYYMMDD-HHmmss-<nightly|manual|pre-migration>.dump.enc` in `LAB_TZ` wall time; written as `.part`, fsynced, then renamed. File layout: `TALABK1` (7 bytes) + 12-byte IV + ciphertext + 16-byte tag. Key: `BACKUP_ENCRYPTION_KEY` (64 hex chars), required when `NODE_ENV=production`; without it (dev/test) backups are disabled and nothing fails. The DB password reaches `pg_dump` through `PG*` env vars, never argv.
- **When:** nightly at 02:00 `LAB_TZ` (checked every minute; catches up after downtime; a failed nightly retries after 1 h); before migrations in the `migrate.js` CLI when `schema_migrations` has rows and files are pending (production: a failed backup exits non-zero and nothing migrates; dev: warning only); manually from the admin UI or `node dist/backup/cli.js`.
- **One at a time:** `pg_try_advisory_lock(727002)` held on one connection for the whole dump or restore. A busy lock returns `409 BACKUP_IN_PROGRESS` (not recorded as a failure).
- **History:** the folder is the history (no table, so a restore never rewrites it). `last-run.json` holds the last attempt per kind (`kind, started_at, finished_at, ok, file?, size_bytes?, error?`).
- **Retention (after each success):** nightly keeps the newest 7 plus the newest of each of the 4 newest ISO weeks; manual and pre-migration keep the newest 5. The newest file of a kind is never deleted.
- **Endpoints (`ADMIN` only):** `GET /api/v1/admin/backups` → `{ items: [{ name, kind, created_at, size_bytes }], enabled, last_success_at, last_attempt_ok, stale, next_nightly_at, last_run }`; `POST /api/v1/admin/backups` → `201` backup item, audits `BACKUP_CREATED` (`409 BACKUP_IN_PROGRESS`, `409 BACKUP_DISABLED`, `500 BACKUP_FAILED`); `GET /api/v1/admin/backups/{name}/download` streams the encrypted file as an attachment and audits `BACKUP_DOWNLOADED` (`404` for unknown or malformed names). Nightly, pre-migration, and terminal backups are not audited.
- **Restore (terminal only, backend stopped):** decrypts the whole file to a 0600 temp file and verifies the GCM tag before touching the database; requires typing the database name; then `DROP SCHEMA public CASCADE; CREATE SCHEMA public;` and `pg_restore --no-owner --single-transaction --exit-on-error` (a plain `--clean` would leave tables a bad migration added). Writes `RESTORE_PERFORMED` (actor NULL, `details: { file, source: "terminal" }`). If the restored `schema_migrations` is behind, the next start migrates again after a pre-migration backup.
