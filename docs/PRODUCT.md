ITSD 85A - Special Topics in Software Development  
Kurt Vincent M. Velasco

# SmartLab: An IoT-Enabled RFID Laboratory Attendance, Workstation Seat-Mapping, and Attendance Enforcement System

**Alternative Working Titles:**
1. Real-Time Laboratory Occupancy and Equipment Accountability Platform Using ESP32 RFID Telemetry and WebSockets
2. Schedule-Aware RFID Laboratory Access Logger with Late/Absent Classification, Geofence-Verified Claims and Live Seat Visualization

## Team Members and Roles
- **Kurt Vincent M. Velasco** - Sole Developer (Project Lead, Full-Stack Development, IoT Integration, and DevOps) *(Note: Requires instructor's written approval for an individual project).*

## 1. Background and Problem
Currently, college computer laboratories rely on paper logbooks for tracking student attendance and workstation usage. This manual process causes bottlenecks at the door, is highly susceptible to "buddy-punching" (proxy attendance), and makes it nearly impossible for Lab Custodians to trace hardware damage (e.g., missing peripherals) to the specific student who last used a machine. Instructors also lack a real-time overview of who is actually present and seated at which terminal during ongoing laboratory periods.

## 2. Objectives
**General Objective:** To design and deploy a technology-integrated software system that automates laboratory attendance, enforces workstation accountability, and flags unverified exits for instructor review in real-time.

**Specific Objectives:**
1. To develop a REST API using Node.js/TypeScript (Fastify) and a PostgreSQL database that manages class schedules, laboratory workstations, and user roles.
2. To integrate an ESP32-based RFID edge node that transmits live attendance taps to the server via MQTT, syncs time via internal NTP, and optimistically caches offline scans in LittleFS for batched HTTP synchronization.
3. To implement a mobile-responsive React 19 web application where students claim specific PC workstations by scanning a physical static QR code on the terminal using a live camera stream (validated by the Browser Geolocation API) and perform geolocation-backed remote time-outs.
4. To provide instructors with a live WebSocket-driven dashboard that visualizes PC occupancy and marks late and absent students.
5. To evaluate the end-to-end latency of the IoT integration and the accuracy of the late/absent classification and the unverified-exit review queue.

## 3. Target Users and Roles
- **Lab Custodian (Admin):** Manages physical laboratory rooms, PC statuses (`AVAILABLE`, `OCCUPIED`, `MAINTENANCE`), generates printable static QR codes for workstations, creates laboratories, assigns the ESP32 kiosk to a laboratory, and maps RFID cards to student ID numbers.
- **Instructor (Staff):** Views the live classroom seat map on a desktop browser via WebSockets, approves/rejects unverified exits, overrides late/absent results, reviews the absence report, and exports attendance reports.
- **Student (Client):** Uses the mobile web application to scan the physical QR code on their assigned PC terminal after tapping in at the door, view their attendance history, and initiate a geolocation-verified remote time-out within the grace window if they forget to tap out at the kiosk.

## 4. Scope and Limitations
**Scope:** The system covers room-level class schedule validation, RFID-based time-in and state-gated time-out, live-camera static QR code workstation claiming paired with geolocation verification, geolocation-backed remote time-outs with automatic class-end workstation release, and real-time dashboard visualization via WebSockets. The public web app is routed through a Caddy reverse proxy and Cloudflare Tunnel, while the ESP32 communicates with Mosquitto and the Fastify backend over the local laboratory LAN.

**Limitations:** The system does not handle official university grading, tuition billing, or official subject enrollment (each class schedule carries its own roster of allowed students, and schedule validation verifies that the laboratory room has an active class block at the time of tap and that the student is on that class's roster). Geolocation tracking is strictly ephemeral (captured only at the exact moment of physical PC QR claiming and Remote Time-Out requests). The ESP32 uses an internal NTP-synced software RTC without an external battery-backed RTC module, accepting taps optimistically while Wi-Fi is temporarily down and deferring schedule validation until batch upload.

## 5. Core Features (MVP / User Stories)
1. **As a Student**, I want to tap my RFID card at the door kiosk to log my presence, with repeat taps before claiming a seat safely re-confirming my check-in without accidentally logging me out.
2. **As a Student**, I want to scan the physical QR code sticker on my PC using my phone's live camera (with GPS verification) to claim my workstation, so that I am accountable for that specific terminal and cannot claim a seat remotely from outside the lab.
3. **As a Student**, I want a 30-minute "Awaiting Time-Out" grace window after class ends to use the "Remote Time-Out" button on my phone if I forget to tap out at the kiosk, so that my PC is immediately freed for the next class while I can still verify my exit via GPS distance.
4. **As an Instructor**, I want to see a live visual seat map of my current class via WebSockets (an empty state when I have no class running), so that I know who is seated at each PC and which students are in `PENDING_SEAT`, `OCCUPIED`, or `AWAITING_TIMEOUT` states.
5. **As an Instructor**, I want unverified exits queued for my approval or rejection, students automatically marked present (up to 10 minutes after class start), late (up to 30 minutes) or absent (after that) with my override, and an absence report, so that attendance is accurate without manual logbooks.
6. **As a Lab Custodian**, I want to mark specific PCs as "Under Maintenance" and manage workstation QR tokens, so that students cannot claim broken computers.
7. **As a Lab Custodian**, I want to view the historical session logs of a specific PC, so that I know who used it last if hardware is reported missing.

## 6. Technology Integration
- **Integration 1: Hybrid IoT Telemetry (MQTT + REST Batch Sync).** An ESP32 microcontroller with an RC522 RFID reader, I2C LCD, and buzzer communicates over the local LAN with an Eclipse Mosquitto container for real-time taps (sub-20ms pub/sub via a `mqtt.js` subscriber running inside the Fastify process) and publishes instant LCD/buzzer acknowledgments. If Wi-Fi drops, the ESP32 logs taps with internal NTP millisecond timestamps to LittleFS and flushes the queued JSON batch via `POST /api/v1/iot/telemetry` (authenticated with `X-Kiosk-Secret`) in a single database transaction upon reconnection. The reader refuses to scan until its first NTP sync, and queued taps keep their original timestamp so a retried tap is never counted twice.
- **Integration 2: Live-Camera QR + Browser Geolocation API.** Students scan a static QR sticker on their PC using the HTML5 MediaDevices (`getUserMedia`) live camera stream (disallowing gallery image uploads) paired with an HTML5 Browser Geolocation capture. Geolocation is also captured during a fallback "Remote Time-Out", where the Fastify backend computes the Haversine geodesic distance against the laboratory's coordinates and geofence radius.
- **Traceability & Evaluation (T4 & T5):** Every live tap, offline batch flush, QR seat claim, and remote time-out records telemetry metrics (13-digit Unix millisecond timestamps and geodesic distance in meters) into the `telemetry_logs` table.
- **Responsible Use (T6):** Expired `AWAITING_TIMEOUT` grace windows become `UNVERIFIED_EXIT` with `review_status = 'PENDING_REVIEW'` rather than automatically penalizing the student, queuing them on the instructor dashboard for human review. Informational tags (`CLOCK_SKEW`) never enter the queue. Geolocation beyond the lab radius blocks the QR claim or Remote Time-Out outright.

## 7. Proposed Technology Stack
- **Frontend Client:** React 19 with Vite and Tailwind CSS v4 (Mobile-responsive PWA and Admin/Instructor Dashboard).
- **Backend API:** Node.js/TypeScript (using the Fastify HTTP framework, an `mqtt.js` subscriber plugin, and an in-process 1-minute schedule ticker).
- **Database:** PostgreSQL 17 (using Docker named volumes for persistence).
- **IoT / Real-time:** Eclipse Mosquitto (MQTT broker) and WebSockets.
- **Deployment (CI/CD):** Docker Engine, Docker Compose, GitHub Actions (Self-hosted runner on WSL2), Caddy v2 (Reverse Proxy), Cloudflare Tunnel (`cloudflared`) for free public HTTPS.

## 8. Initial Data Model
1. **users** (`id`, `full_name`, `email`, `password_hash` [Argon2id/bcrypt], `role`, `student_id`, `rfid_uid_hash` [UNIQUE B-Tree Index, deterministic HMAC-SHA256 with server secret], `rfid_blocked_at`, `created_at`).
2. **laboratories** (`id`, `kiosk_id` [UNIQUE, nullable], `room_name`, `location_lat`, `location_lng`, `geofence_radius_m`) and **workstations** (`id`, `lab_id`, `pc_number`, `qr_token` [UNIQUE], `status` [`AVAILABLE` | `OCCUPIED` | `MAINTENANCE`]).
3. **class_schedules** (`id`, `instructor_id`, `lab_id`, `subject_code`, `section`, `day_of_week`, `start_time`, `end_time`).
4. **attendance_sessions** (`id`, `user_id`, `schedule_id`, `workstation_id`, `time_in`, `time_out`, `claim_lat`, `claim_lng`, `timeout_lat`, `timeout_lng`, `status` [`PENDING_SEAT` | `OCCUPIED` | `AWAITING_TIMEOUT` | `COMPLETED` | `UNVERIFIED_EXIT` | `EXPIRED`], `result` [`PRESENT` | `LATE` | `ABSENT`], `notes`, `review_status` [`NONE` | `PENDING_REVIEW` | `APPROVED` | `REJECTED`]).
5. **telemetry_logs** (`id`, `kiosk_id`, `lab_id`, `event_type` [`LIVE_TAP` | `OFFLINE_BATCH` | `QR_CLAIM` | `REMOTE_TIMEOUT`], `payload` [JSONB], `distance_m`, `recorded_at`, `ingested_at`).

## 9. Proposed REST & IoT Resources
All REST endpoints follow standards prefixed with `/api/v1/`, complemented by local MQTT telemetry topics:
- **MQTT `smartlab/kiosk/{kiosk_id}/tap` & `smartlab/kiosk/{kiosk_id}/ack`** - Bi-directional real-time RFID tap telemetry and LCD status acknowledgment.
- **`POST /api/v1/auth/login`** - Authenticate user and return JWT.
- **`POST /api/v1/users/{id}/rfid`** - Custodian endpoint to register and HMAC-SHA256 hash an RFID card UID to a user profile.
- **`GET /api/v1/workstations`** - List PCs and real-time statuses for a lab (supports pagination/filtering).
- **`PATCH /api/v1/workstations/{id}`** - Custodian endpoint to toggle PC status (`AVAILABLE` | `MAINTENANCE`) or rotate `qr_token`.
- **`GET /api/v1/attendance-sessions`** - List/filter sessions (supports `?me=true&active=true` for Student PWA active session lookup, `?workstation_id={id}` for Custodian hardware accountability logs, and `?schedule_id={id}&export=csv` for Instructor attendance exports).
- **`POST /api/v1/iot/telemetry`** - LAN endpoint (`X-Kiosk-Secret`) for flushing batched offline LittleFS scans (`is_offline_batch: true`) and executing CI/CD tap simulations.
- **`PATCH /api/v1/attendance-sessions/{id}`** - Claim a workstation (`claim_seat`), submit a fallback exit (`remote_timeout`), resolve unverified exits (`instructor_review`), or override results (`set_result`).
- **`GET /api/v1/iot/live`** - WebSocket upgrade endpoint for the instructor dashboard.
- **`GET /api/health`** - CI/CD health check returning build and commit metadata.

## 10. Data Privacy Considerations
The system complies with the Philippine Data Privacy Act of 2012 (RA 10173). Personal data collected is limited to student full names, ID numbers, emails, and class schedules. User passwords use salted Argon2id/bcrypt while RFID card UIDs use deterministic server-peppered HMAC-SHA256 so cards cannot be reversed from a database dump while preserving $O(\log n)$ indexed lookup performance. Location data (GPS) is captured strictly on user-initiated QR seat claims and Remote Time-Outs under RA 10173 and is never tracked continuously. The API enforces strict role-based access control (RBAC).

## 11. Timeline
- **Week 1-2:** Finalize proposal, secure instructor approval for sole developer status, create GitHub repository, setup CI/CD pipeline, and generate design artifacts (ERD, UI Wireframes, OpenAPI).
- **Week 3-4 (MVP):** Implement Fastify backend CRUD, authentication, and the React web app. Establish base ESP32 MQTT/REST communication.
- **Week 5-6:** Finalize live WebSocket dashboard, Geolocation distance calculation, and deploy to WSL2 server via Cloudflare Tunnel.
- **Week 7:** Conduct User Acceptance Testing (UAT) with 5 target users, evaluate IoT latency metrics (T5), and complete draft documentation.
- **Week 8:** Finalize v1.0 release, submit System Documentation and IEEE Research Paper, and conduct final defense.
