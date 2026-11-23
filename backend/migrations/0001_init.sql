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

CREATE TABLE laboratories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kiosk_id VARCHAR(50) UNIQUE NOT NULL,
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

CREATE TABLE class_schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    instructor_id UUID NOT NULL REFERENCES users(id),
    lab_id UUID NOT NULL REFERENCES laboratories(id) ON DELETE CASCADE,
    subject_code VARCHAR(50) NOT NULL,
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
    kiosk_id VARCHAR(50) NOT NULL REFERENCES laboratories(kiosk_id) ON UPDATE CASCADE,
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

-- Read paths: a student's sessions, a class's sessions, a PC's history, the ticker scans.
CREATE INDEX idx_sessions_user_time ON attendance_sessions(user_id, time_in DESC);
CREATE INDEX idx_sessions_schedule_time ON attendance_sessions(schedule_id, time_in DESC);
CREATE INDEX idx_sessions_workstation_time ON attendance_sessions(workstation_id, time_in DESC) WHERE workstation_id IS NOT NULL;
CREATE INDEX idx_sessions_status ON attendance_sessions(status) WHERE status IN ('PENDING_SEAT', 'OCCUPIED', 'AWAITING_TIMEOUT');
