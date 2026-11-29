CREATE TABLE display_device (
 token_hash TEXT PRIMARY KEY, store_id INTEGER NOT NULL REFERENCES store(id),
 owner_uid TEXT NOT NULL REFERENCES staff_account(uid), revoked INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX display_device_store ON display_device(store_id);
