-- A laboratory may have no kiosk; the one ESP32 is assigned to a lab by the custodian and can move between labs.
ALTER TABLE laboratories ALTER COLUMN kiosk_id DROP NOT NULL;

-- Telemetry keeps the device id as sent and records which lab it belonged to when written.
ALTER TABLE telemetry_logs DROP CONSTRAINT IF EXISTS telemetry_logs_kiosk_id_fkey;
ALTER TABLE telemetry_logs ALTER COLUMN kiosk_id DROP NOT NULL;
ALTER TABLE telemetry_logs ADD COLUMN lab_id UUID REFERENCES laboratories(id) ON DELETE SET NULL;
UPDATE telemetry_logs t SET lab_id = l.id FROM laboratories l WHERE l.kiosk_id = t.kiosk_id;
-- Kiosk "last tap" lookup.
CREATE INDEX idx_telemetry_kiosk_ingested ON telemetry_logs(kiosk_id, ingested_at DESC);

-- Optional free-text section, for example 'BSIT 3A'.
ALTER TABLE class_schedules ADD COLUMN section VARCHAR(50);
