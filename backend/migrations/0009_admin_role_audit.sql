ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'ADMIN';

CREATE TABLE audit_logs (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    occurred_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actor_id     UUID,                 -- no FK: history outlives the account
    actor_role   user_role,
    action       VARCHAR(40) NOT NULL,
    target_type  VARCHAR(40),
    target_id    VARCHAR(64),          -- uuid, or kiosk_id (varchar)
    target_label VARCHAR(200),         -- NULL for student targets
    details      JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX idx_audit_logs_time   ON audit_logs (occurred_at DESC, id DESC);
CREATE INDEX idx_audit_logs_actor  ON audit_logs (actor_id, occurred_at DESC);
CREATE INDEX idx_audit_logs_action ON audit_logs (action, occurred_at DESC);
CREATE INDEX idx_audit_logs_target ON audit_logs (target_type, target_id);

CREATE FUNCTION audit_logs_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only' USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE TRIGGER trg_audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_append_only();
