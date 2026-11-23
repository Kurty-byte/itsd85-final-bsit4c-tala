-- 1. Guarantee lowercase emails at the schema level so users_email_key serves case-insensitive lookups.
UPDATE users SET email = lower(btrim(email)) WHERE email <> lower(btrim(email));
ALTER TABLE users ADD CONSTRAINT users_email_lower_check CHECK (email = lower(email));

-- 2. class_schedules: tap schedule lookup, overlap/conflict checks, instructor scoping, and catalog counts.
CREATE INDEX idx_schedules_semester_lab_day ON class_schedules (semester_id, lab_id, day_of_week);
CREATE INDEX idx_schedules_instructor_semester ON class_schedules (instructor_id, semester_id);
CREATE INDEX idx_schedules_subject ON class_schedules (subject_id);
CREATE INDEX idx_schedules_section ON class_schedules (section_id);

-- 3. telemetry_logs: lab FK (ON DELETE SET NULL) and partial index for kiosk "last tap seen" LATERAL query.
CREATE INDEX idx_telemetry_lab ON telemetry_logs (lab_id) WHERE lab_id IS NOT NULL;
DROP INDEX IF EXISTS idx_telemetry_kiosk_ingested;
CREATE INDEX idx_telemetry_kiosk_ingested ON telemetry_logs (kiosk_id, ingested_at DESC)
    WHERE event_type IN ('LIVE_TAP', 'OFFLINE_BATCH');

-- 4. attendance_sessions: global time_in sort/filter and pending review queue.
CREATE INDEX idx_sessions_time_in ON attendance_sessions (time_in DESC, id);
CREATE INDEX idx_sessions_pending_review ON attendance_sessions (time_in DESC)
    WHERE review_status = 'PENDING_REVIEW';

-- 5. Unindexed foreign keys and log lookups on user/request deletion and detail views.
CREATE INDEX idx_class_enrollments_user ON class_enrollments (user_id);
CREATE INDEX idx_enrollment_batch_items_user ON enrollment_batch_items (user_id);
CREATE INDEX idx_room_use_requests_requester ON room_use_requests (requester_id, created_at DESC);
CREATE INDEX idx_room_use_requests_endorser ON room_use_requests (endorser_id, created_at DESC)
    WHERE endorser_id IS NOT NULL;
CREATE INDEX idx_room_use_logs_request_time ON room_use_logs (request_id, time_in);
CREATE INDEX idx_room_use_logs_user ON room_use_logs (user_id);
