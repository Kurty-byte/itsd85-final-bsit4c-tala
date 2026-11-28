-- Multi-kiosk registry, semester lifecycle, and many-to-many student-section bindings.

CREATE TABLE kiosks (
    kiosk_id VARCHAR(50) PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO kiosks (kiosk_id, name)
SELECT DISTINCT kiosk_id, kiosk_id FROM laboratories WHERE kiosk_id IS NOT NULL
ON CONFLICT DO NOTHING;

ALTER TABLE laboratories
    ADD CONSTRAINT fk_laboratories_kiosk
    FOREIGN KEY (kiosk_id) REFERENCES kiosks(kiosk_id) ON DELETE SET NULL;

CREATE UNIQUE INDEX idx_laboratories_room_name ON laboratories (lower(room_name));

CREATE TABLE semesters (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ended_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX idx_semesters_name ON semesters (lower(name));
CREATE UNIQUE INDEX idx_semesters_one_active ON semesters (is_active) WHERE is_active = TRUE;

INSERT INTO semesters (name, is_active) VALUES ('Default Semester', TRUE);

ALTER TABLE class_schedules ADD COLUMN semester_id UUID REFERENCES semesters(id);
UPDATE class_schedules SET semester_id = (SELECT id FROM semesters WHERE is_active = TRUE LIMIT 1);
ALTER TABLE class_schedules ALTER COLUMN semester_id SET NOT NULL;

CREATE TABLE section_members (
    section_id UUID NOT NULL REFERENCES sections(id) ON DELETE RESTRICT,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    bound_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (section_id, user_id)
);
CREATE INDEX idx_section_members_user ON section_members (user_id);
