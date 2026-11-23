-- 1. Expand telemetry_event enum for auditable fallbacks and PC reassignment.
ALTER TYPE telemetry_event ADD VALUE IF NOT EXISTS 'MANUAL_OVERRIDE';
ALTER TYPE telemetry_event ADD VALUE IF NOT EXISTS 'PC_REASSIGNED';

-- 2. Structured name columns on users with safe backfill from existing full_name.
ALTER TABLE users
    ADD COLUMN f_name VARCHAR(80),
    ADD COLUMN m_name VARCHAR(80),
    ADD COLUMN l_name VARCHAR(80),
    ADD COLUMN suffix VARCHAR(20);

UPDATE users SET
    l_name = CASE
        WHEN position(',' IN full_name) > 0 THEN left(btrim(split_part(full_name, ',', 1)), 80)
        WHEN full_name ~ '\s' THEN left(btrim(substring(full_name FROM '\S+$')), 80)
        ELSE left(btrim(full_name), 80)
    END,
    f_name = CASE
        WHEN position(',' IN full_name) > 0 THEN left(COALESCE(NULLIF(btrim(split_part(full_name, ',', 2)), ''), btrim(split_part(full_name, ',', 1))), 80)
        WHEN full_name ~ '\s' THEN left(btrim(regexp_replace(full_name, '\s+\S+$', '')), 80)
        ELSE left(btrim(full_name), 80)
    END;

ALTER TABLE users
    ALTER COLUMN f_name SET NOT NULL,
    ALTER COLUMN l_name SET NOT NULL;

ALTER TABLE users DROP COLUMN full_name;

ALTER TABLE users
    ADD COLUMN full_name VARCHAR(265) GENERATED ALWAYS AS (
        btrim(f_name)
        || CASE WHEN m_name IS NOT NULL AND btrim(m_name) <> '' THEN ' ' || upper(left(btrim(m_name), 1)) || '.' ELSE '' END
        || ' ' || btrim(l_name)
        || CASE WHEN suffix IS NOT NULL AND btrim(suffix) <> '' THEN ' ' || btrim(suffix) ELSE '' END
    ) STORED;

-- 3. Relax laboratory geofence ceiling from 50m to 150m (default stays 50.00m).
ALTER TABLE laboratories DROP CONSTRAINT IF EXISTS laboratories_geofence_radius_m_check;
ALTER TABLE laboratories ADD CONSTRAINT laboratories_geofence_radius_m_check CHECK (geofence_radius_m BETWEEN 30 AND 150);

-- 4. Persisted Bulk Student & Card Enrollment batches.
CREATE TYPE enrollment_batch_status AS ENUM ('ACTIVE', 'ARCHIVED');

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

CREATE INDEX idx_enrollment_batches_status_created ON enrollment_batches(status, created_at DESC);
