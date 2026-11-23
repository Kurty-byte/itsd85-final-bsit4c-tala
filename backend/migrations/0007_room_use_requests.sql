-- Room Use Requests and Kiosk Room-Use Entry/Exit Logs.

CREATE TYPE room_request_status AS ENUM (
    'PENDING_ENDORSEMENT',
    'PENDING_CUSTODIAN_APPROVAL',
    'APPROVED',
    'REJECTED',
    'CANCELLED'
);

CREATE TABLE room_use_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    permission_code VARCHAR(32) UNIQUE,
    lab_id UUID NOT NULL REFERENCES laboratories(id) ON DELETE RESTRICT,
    requester_id UUID NOT NULL REFERENCES users(id),
    endorser_id UUID REFERENCES users(id),
    custodian_id UUID REFERENCES users(id),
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
