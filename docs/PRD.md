# Product Requirements Document (PRD)

## 1. Product Overview & Vision
SmartLab eliminates paper logbooks, stops proxy attendance ("buddy-punching"), and establishes per-workstation hardware accountability in university computer laboratories. By combining RFID door kiosks, live-camera static QR workstation claiming, geolocation verification, and real-time WebSocket seat mapping, SmartLab ensures precise physical tracking while preserving student privacy and operational efficiency.

## 2. User Personas & Core Workflows
- **Student Workflow:** Door RFID Tap-In (`PENDING_SEAT`) $\rightarrow$ Student PWA fetches active session (`GET /api/v1/attendance-sessions?me=true&active=true`) $\rightarrow$ Live-Camera PC QR Scan + Geolocation (`OCCUPIED`) $\rightarrow$ Normal Door Tap-Out (`COMPLETED`) OR Class-End Auto-Release (`AWAITING_TIMEOUT` for 30 minutes) $\rightarrow$ Geolocation Remote Time-Out (`COMPLETED`) or grace expiry (`UNVERIFIED_EXIT`).
- **Instructor Workflow:** Class Roster Editing for own classes $\rightarrow$ Live WebSocket Seat Map Monitoring $\rightarrow$ Reviewing Orthogonal Anomaly Flags (`is_flagged = true`, `review_status = 'PENDING_REVIEW'`) & Unverified Exits $\rightarrow$ Manual Seat Override $\rightarrow$ Attendance CSV Export (`GET /api/v1/attendance-sessions?schedule_id={id}&export=csv`).
- **Lab Custodian Workflow:** Laboratory Setup (create, deactivate, delete) & Geofence $\rightarrow$ People Management (student and instructor accounts, CSV bulk import, RFID binding) $\rightarrow$ Class Schedules & Rosters $\rightarrow$ Room & Geofence Setup $\rightarrow$ Workstation Registration & Static QR Sheet Printing (`PATCH /api/v1/workstations/{id}`) $\rightarrow$ RFID Card Enrollment (`POST /api/v1/users/{id}/rfid`) $\rightarrow$ Per-PC Historical Audit Trail Lookup (`GET /api/v1/attendance-sessions?workstation_id={id}`).

## 3. Functional Requirements Matrix
- **FR-01 (RFID Check-In & State-Gated Tap-Out):** Repeat taps while in `PENDING_SEAT` within 10 minutes re-confirm check-in on the I2C LCD without logging out. Normal `COMPLETED` door tap-outs require the session to be in `OCCUPIED`.
- **FR-02 (Anti-Proxy Cadence Heuristic):** Flags consecutive taps of distinct RFID cards occurring faster than $2000\text{ ms}$ using 13-digit Unix millisecond `recorded_at_ms` timestamps, setting `is_flagged = true` and `review_status = 'PENDING_REVIEW'` without blocking seat claiming.
- **FR-03 (Live-Camera Static QR Workstation Claiming):** Uses `getUserMedia` camera stream only; blocks file upload; verifies Haversine distance against `geofence_radius_m` (default $50.00\text{ m}$).
- **FR-04 (Schedule-Driven Workstation Release & `AWAITING_TIMEOUT` Grace Period):** 1-minute ticker frees PCs at `class_schedules.end_time` so incoming classes can scan immediately; gives outgoing students 30 minutes to complete Remote Time-Out.
- **FR-05 (Offline ESP32 LittleFS Queue & Batch Flush):** Caches `[uid, recorded_at_ms]` when Wi-Fi drops; flushes atomically via `POST /api/v1/iot/telemetry` on reconnect.
- **FR-06 (Live Instructor WebSocket Seat Map):** `GET /api/v1/iot/live` pushes sub-second state and anomaly changes.
- **FR-07 (Human-in-the-Loop Anomaly Resolution Queue):** Instructors approve or reject sessions where `review_status = 'PENDING_REVIEW'` or `status = 'UNVERIFIED_EXIT'` via `PATCH /api/v1/attendance-sessions/{id}`.
- **FR-08 (Custodian Equipment Accountability Log):** Filter historical `attendance_sessions` by `workstation_id` and date range (`from`, `to`) via `GET /api/v1/attendance-sessions`.
- **FR-09 (Role-Based Access Control):** Enforces Student, Instructor, and Custodian JWT claims across all `/api/v1/` routes.
- **FR-10 (RA 10173 Privacy & Ephemeral Geolocation Compliance):** Ephemeral GPS capture only during user-initiated QR seat claims and Remote Time-Outs.
- **FR-11 (Account & Roster Management):** Custodians create, edit, deactivate and delete student and instructor accounts (temporary one-time password, forced change at first login), bulk-import students from CSV (all-or-nothing with per-row errors), bind and unbind RFID cards (one card per user, unique), and manage class rosters (custodian or the class's instructor). Inactive accounts cannot log in or tap. A tap by a student not on a non-empty roster is accepted but flagged `NOT_ON_ROSTER` for instructor review. Accounts with attendance history cannot be deleted. Custodians can also enroll a card by tapping it at a kiosk: while listening is armed (60 seconds, custodian sockets only), the live page shows the tapped UID and whether the card is already enrolled (`CARD_TAPPED`), and the custodian confirms the binding.
- **FR-12 (Laboratory Lifecycle):** Custodians create, edit, deactivate and delete laboratories (unique `kiosk_id`, geofence 30 to 50 m). Taps on unknown or inactive kiosks are rejected. Laboratories with attendance history cannot be deleted.
- **FR-13 (Tap Idempotency & Trusted Device Clock):** The same physical tap, delivered twice (late ack followed by an offline batch flush, or MQTT redelivery), creates one session change and returns the original acknowledgment. Kiosks refuse to scan until their first NTP sync so `recorded_at_ms` is always real Unix time; a live tap more than 5 minutes off server time is processed with server time and flagged `CLOCK_SKEW`. Raw RFID UIDs are never logged or stored.

## 4. Non-Functional Requirements & Acceptance Criteria
- **NFR-01 (End-to-End Live Tap Latency):** Under $250\text{ ms}$ from RC522 read to WebSocket broadcast on local LAN.
- **NFR-02 (RFID Lookup Speed):** Under $5\text{ ms}$ PostgreSQL index lookup via HMAC-SHA256 `rfid_uid_hash`.
- **NFR-03 (Offline Reliability):** Zero lost taps during Wi-Fi outages up to 500 queued events in ESP32 LittleFS.
- **NFR-04 (Mobile Compatibility):** Responsive React 19 PWA supporting Chrome/Safari mobile camera and geolocation permissions over HTTPS (Cloudflare Tunnel / Caddy).
