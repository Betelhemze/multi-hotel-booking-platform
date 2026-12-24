ALTER TABLE users
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE hotels
  ADD COLUMN IF NOT EXISTS applicant_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;

UPDATE hotels
SET applicant_id = manager_id
WHERE applicant_id IS NULL AND manager_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS hotels_status_created_idx
  ON hotels(status, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS hotels_pending_applicant_uidx
  ON hotels(applicant_id)
  WHERE status='PENDING' AND applicant_id IS NOT NULL;

ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS event_key TEXT UNIQUE;

ALTER TABLE audit_logs
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS event_key TEXT UNIQUE;

CREATE INDEX IF NOT EXISTS users_role_created_idx
  ON users(role, created_at DESC);
