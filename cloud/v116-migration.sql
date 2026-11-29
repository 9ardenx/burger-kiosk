-- Additive onboarding metadata. Existing members and business rows keep their values.
ALTER TABLE store ADD COLUMN business_name TEXT;
ALTER TABLE store ADD COLUMN business_number TEXT;
ALTER TABLE store ADD COLUMN business_owner TEXT;
ALTER TABLE store ADD COLUMN business_phone TEXT;
ALTER TABLE store ADD COLUMN business_completed_at TEXT;
ALTER TABLE store ADD COLUMN profile_write_tag TEXT;
ALTER TABLE store_member ADD COLUMN setup_required INTEGER NOT NULL DEFAULT 0 CHECK(setup_required IN (0,1));
ALTER TABLE store_invitation ADD COLUMN flow TEXT NOT NULL DEFAULT 'legacy' CHECK(flow IN ('legacy','email_link'));
ALTER TABLE store_invitation ADD COLUMN mail_status TEXT NOT NULL DEFAULT 'NOT_SENT';
ALTER TABLE store_invitation ADD COLUMN mail_attempted_at INTEGER;
ALTER TABLE store_invitation ADD COLUMN mail_sent_at INTEGER;
ALTER TABLE store_invitation ADD COLUMN mail_attempt_id TEXT;
ALTER TABLE store_invitation ADD COLUMN mail_error TEXT;
