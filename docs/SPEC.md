# Technical Specification (SPEC)

## 1. System Architecture & Data Flow
- **Local LAN path:** ESP32 $\leftrightarrow$ Eclipse Mosquitto (`:1883`) $\leftrightarrow$ Go `paho.mqtt.golang` Worker Goroutine & `POST /api/v1/iot/telemetry` (`X-Kiosk-Secret`).
- **Public HTTPS path:** Student/Instructor Browsers $\leftrightarrow$ Cloudflare Tunnel (`cloudflared`) $\leftrightarrow$ Caddy v2 Reverse Proxy $\leftrightarrow$ React 19 Vite SPA & Go Gin REST/WebSocket API.
- **Shared Layer:** Shared `AttendanceService` layer inside the Go binary handling both MQTT live events and HTTP batch/simulation requests.

## 2. Session & Workstation State Machine
- **Lifecycle States (`session_status`):** `PENDING_SEAT`, `OCCUPIED`, `AWAITING_TIMEOUT`, `COMPLETED`, `UNVERIFIED_EXIT`, `EXPIRED`.
- **Orthogonal Anomaly Fields:** `is_flagged` (`BOOLEAN`), `flag_reason` (`VARCHAR`), and `review_status` (`NONE` | `PENDING_REVIEW` | `APPROVED` | `REJECTED`). Keeping anomaly flags orthogonal ensures that when a student with a flagged rapid tap scans a PC QR code, transitioning status from `PENDING_SEAT` to `OCCUPIED` preserves `is_flagged = TRUE` and `review_status = 'PENDING_REVIEW'` for the instructor.
- **Transition Rules:**
  1. **Door RFID Tap-In:** Creates session in `PENDING_SEAT`. If the student taps the same card again within 10 minutes while still in `PENDING_SEAT`, the kiosk re-confirms check-in on the LCD (`ALREADY_CHECKED_IN`, idempotent no-op).
  2. **Static PC QR Scan + GPS:** Transitions session from `PENDING_SEAT` to `OCCUPIED`, linking `workstation_id` and setting PC status to `OCCUPIED`. If GPS distance exceeds `geofence_radius_m`, sets `is_flagged = TRUE`, `flag_reason = 'GEOFENCE_CLAIM_EXCEEDED'`, and `review_status = 'PENDING_REVIEW'`.
  3. **Normal Door Tap-Out:** If session is in `OCCUPIED`, transitions to `COMPLETED` and frees PC status to `AVAILABLE`.
  4. **Unclaimed Seat Expiry (10-min Ticker Rule):** If a session remains in `PENDING_SEAT` for more than 10 minutes without claiming a workstation, the 1-minute ticker transitions it to `EXPIRED` (or if the student taps at the door after 10 minutes without ever claiming a PC, transitions to `UNVERIFIED_EXIT` with `flag_reason = 'UNCLAIMED_SEAT_EXIT'`).
  5. **Class `end_time` Ticker (1-min interval):** Automatically transitions active `OCCUPIED` sessions to `AWAITING_TIMEOUT` and immediately releases PC status to `AVAILABLE` for incoming classes.
  6. **30-Minute Grace Window:** Student can trigger Remote Time-Out (`PATCH /api/v1/attendance-sessions/{id}`) with GPS check to transition `AWAITING_TIMEOUT` to `COMPLETED` (flagging `GEOFENCE_TIMEOUT_EXCEEDED` if distance exceeds `geofence_radius_m`). If unclosed after 30 minutes, the 1-minute ticker transitions the session to `UNVERIFIED_EXIT` (`is_flagged = TRUE`, `review_status = 'PENDING_REVIEW'`).
  7. **Inactive Accounts & Laboratories:** A tap from a user with `is_active = FALSE` is rejected (`INVALID_CARD`, LCD `ACCOUNT INACTIVE`). A tap on a `kiosk_id` that is unknown or belongs to a laboratory with `is_active = FALSE` is rejected (`NO_SCHEDULE`, LCD `UNKNOWN KIOSK` / `LAB INACTIVE`). No session is created in either case.
  8. **Class Roster Check:** If the matched schedule has rows in `class_enrollments` and the student is not one of them, the tap-in still creates a `PENDING_SEAT` session but sets `is_flagged = TRUE`, `flag_reason = 'NOT_ON_ROSTER'`, `review_status = 'PENDING_REVIEW'` (flags never block check-in). A schedule with no enrollments is an open class and is never flagged for roster reasons. If the tap is also a `RAPID_CADENCE_PROXY` anomaly, `flag_reason` keeps `RAPID_CADENCE_PROXY`.

## 3. PostgreSQL 17 Database Schema (DDL Specification)

```sql
CREATE TYPE user_role AS ENUM ('STUDENT', 'INSTRUCTOR', 'CUSTODIAN');
CREATE TYPE pc_status AS ENUM ('AVAILABLE', 'OCCUPIED', 'MAINTENANCE');
CREATE TYPE session_status AS ENUM ('PENDING_SEAT', 'OCCUPIED', 'AWAITING_TIMEOUT', 'COMPLETED', 'UNVERIFIED_EXIT', 'EXPIRED');
CREATE TYPE review_state AS ENUM ('NONE', 'PENDING_REVIEW', 'APPROVED', 'REJECTED');
CREATE TYPE telemetry_event AS ENUM ('LIVE_TAP', 'OFFLINE_BATCH', 'QR_CLAIM', 'REMOTE_TIMEOUT');

CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name VARCHAR(150) NOT NULL,
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role user_role NOT NULL DEFAULT 'STUDENT',
    student_id VARCHAR(50) UNIQUE,
    rfid_uid_hash VARCHAR(64) UNIQUE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX idx_users_rfid_uid_hash ON users(rfid_uid_hash);

CREATE TABLE laboratories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kiosk_id VARCHAR(50) UNIQUE NOT NULL,
    room_name VARCHAR(100) NOT NULL,
    location_lat NUMERIC(10, 8) NOT NULL,
    location_lng NUMERIC(11, 8) NOT NULL,
    geofence_radius_m NUMERIC(6, 2) NOT NULL DEFAULT 50.00,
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

CREATE TABLE class_schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    instructor_id UUID NOT NULL REFERENCES users(id),
    lab_id UUID NOT NULL REFERENCES laboratories(id) ON DELETE CASCADE,
    subject_code VARCHAR(50) NOT NULL,
    day_of_week INT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
    start_time TIME NOT NULL,
    end_time TIME NOT NULL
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
    is_flagged BOOLEAN NOT NULL DEFAULT FALSE,
    flag_reason VARCHAR(100),
    review_status review_state NOT NULL DEFAULT 'NONE'
);

CREATE TABLE telemetry_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kiosk_id VARCHAR(50) NOT NULL REFERENCES laboratories(kiosk_id),
    event_type telemetry_event NOT NULL,
    payload JSONB NOT NULL,
    cadence_delta_ms INT,
    distance_m NUMERIC(8, 2),
    anomaly_score NUMERIC(5, 2) DEFAULT 0.00,
    recorded_at TIMESTAMPTZ NOT NULL,
    ingested_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

## 4. Cryptographic & Anomaly Detection Specifications
- **Password Hashing:** Argon2id / bcrypt with random per-user salt.
- **RFID UID Hashing:** `HMAC-SHA256(normalized_uppercase_uid, RFID_HMAC_SECRET)` stored as a 64-character hex string in `users.rfid_uid_hash`.
- **Anti-Proxy Cadence Formula:** $\Delta t_{\text{ms}} = \text{recorded\_at\_ms}_{\text{current}} - \text{recorded\_at\_ms}_{\text{previous}}$ evaluated per `kiosk_id` only when $\text{UID}_{\text{current}} \neq \text{UID}_{\text{previous}}$. Flags anomaly (`is_flagged = TRUE`, `flag_reason = 'RAPID_CADENCE_PROXY'`, `review_status = 'PENDING_REVIEW'`) if $\Delta t_{\text{ms}} < 2000\text{ ms}$.
- **Temporary Passwords:** Accounts created by a custodian receive a random temporary password, hashed like any other password, returned to the creator exactly once, with `must_change_password = TRUE` until the user sets their own via `POST /api/v1/auth/change-password`.
- **Geodesic Distance Formula:** Haversine formula computing distance $d$ in meters between student $(\text{lat}, \text{lng})$ and laboratory $(\text{location\_lat}, \text{location\_lng})$. Flags anomaly if $d > \text{geofence\_radius\_m}$ (default $50.00\text{ m}$, configurable between $30.00\text{ m}$ and $50.00\text{ m}$ per laboratory to account for indoor GPS drift).

## 5. MQTT Topic Contract & REST API Payloads
- **`smartlab/kiosk/{lab_id}/tap`** JSON payload (13-digit Unix epoch milliseconds):
  `{ "kiosk_id": "lab-1", "rfid_uid": "04A1B2C3", "recorded_at_ms": 1763164800125 }`
- **`smartlab/kiosk/{lab_id}/ack`** JSON payload:
  `{ "status": "CHECKED_IN" | "CHECKED_OUT" | "ALREADY_CHECKED_IN" | "INVALID_CARD" | "NO_SCHEDULE", "student_name": "Velasco, K.", "lcd_line_1": "CHECKED IN", "lcd_line_2": "SCAN PC QR CODE", "beep_pattern": "SHORT_DOUBLE" }`
- **`POST /api/v1/iot/telemetry`** Offline batch flush schema:
  `{ "kiosk_id": "lab-1", "is_offline_batch": true, "scans": [{ "rfid_uid": "04A1B2C3", "recorded_at_ms": 1763164800125 }] }`
- **`PATCH /api/v1/attendance-sessions/{id}`** Action schemas:
  1. **Student QR Seat Claim:** `{ "action": "claim_seat", "qr_token": "pc-101-token-hash", "lat": 7.859612, "lng": 125.051522 }`
  2. **Student Remote Time-Out:** `{ "action": "remote_timeout", "lat": 7.859612, "lng": 125.051522 }`
  3. **Instructor Anomaly Review / Override:** `{ "action": "instructor_review", "review_status": "APPROVED" | "REJECTED", "workstation_id": "optional-override-uuid" }`
- **`PATCH /api/v1/workstations/{id}`** Custodian maintenance/QR rotation/renumber schema:
  `{ "status": "AVAILABLE" | "MAINTENANCE", "regenerate_qr": false, "pc_number": 7 }` (all fields optional)
- **`POST /api/v1/workstations`** `{ "lab_id": "uuid", "pc_number": 16 }` (QR token generated server-side). **`DELETE /api/v1/workstations/{id}`**.
- **`POST /api/v1/users/{id}/rfid`** Custodian card enrollment schema:
  `{ "rfid_uid": "04A1B2C3" }`. **`DELETE /api/v1/users/{id}/rfid`** unbinds the card. A card already bound to another user returns `409`.
- **Laboratories (CUSTODIAN):** `GET/POST /api/v1/laboratories`, `PATCH/DELETE /api/v1/laboratories/{id}`.
  Body: `{ "room_name": "CISC - Lab25", "kiosk_id": "kiosk-lab25", "location_lat": 7.8596, "location_lng": 125.0515, "geofence_radius_m": 50, "is_active": true }` (radius 30 to 50).
- **Class schedules (CUSTODIAN):** `GET/POST /api/v1/class-schedules`, `PATCH/DELETE /api/v1/class-schedules/{id}`.
  Body: `{ "lab_id", "instructor_id", "subject_code", "day_of_week", "start_time", "end_time" }`. Overlapping slots in the same lab and day return `422`.
- **Class rosters:** `GET/PUT /api/v1/class-schedules/{id}/roster` with `{ "user_ids": ["uuid"] }`. Allowed for `CUSTODIAN`, or for the `INSTRUCTOR` who owns the schedule. Only active students.
- **Users (CUSTODIAN):** `GET/POST /api/v1/users`, `PATCH/DELETE /api/v1/users/{id}`.
  Body: `{ "full_name", "email", "role": "STUDENT" | "INSTRUCTOR", "student_id", "rfid_uid", "is_active" }`. `POST` returns `{ "user": {...}, "temporary_password": "..." }` once.
- **`POST /api/v1/users/import`** Student CSV (`full_name,email,student_id[,rfid_uid]`), all-or-nothing: `201` with `{ "created": [{ "email", "temporary_password" }] }` (shown once) when every row is valid, otherwise `422` with `{ "errors": [{ "row": 3, "field": "email", "message": "..." }] }` and nothing imported.
- **`POST /api/v1/auth/change-password`** `{ "current_password", "new_password" }` (any authenticated role); clears `must_change_password`.
- **Deletes:** a laboratory, workstation, schedule or user referenced by `attendance_sessions` returns `409 Conflict` (use `is_active = false` for users and laboratories). Deleting a laboratory with no sessions cascades its workstations, schedules and enrollments.
- **`GET /api/v1/attendance-sessions`** also accepts `from` and `to` (ISO dates, inclusive) to filter by `time_in` (FR-08).
- **`GET /api/v1/iot/live`** WebSocket event envelope:
  `{ "event": "SESSION_UPDATED" | "WORKSTATION_UPDATED" | "ANOMALY_FLAGGED", "payload": { ... } }`

## 6. ESP32 Firmware & Offline Sync Protocol
- **Boot Sequence:** Connect Wi-Fi $\rightarrow$ Sync NTP (`pool.ntp.org`) to internal RTC $\rightarrow$ Mount LittleFS $\rightarrow$ If `/offline_queue.jsonl` exists, `POST /api/v1/iot/telemetry` with `X-Kiosk-Secret` and delete file on `HTTP 200 OK` $\rightarrow$ Connect to Mosquitto broker.
- **Runtime Loop:** Read RC522 UID $\rightarrow$ Capture 13-digit `recorded_at_ms` $\rightarrow$ If MQTT connected, publish to `smartlab/kiosk/{lab_id}/tap` and await `/ack` (with $1.5\text{ s}$ timeout fallback to LittleFS) $\rightarrow$ If disconnected, append JSON line to `/offline_queue.jsonl` and display `"OFFLINE: SAVED"` on 16x2 I2C LCD.
