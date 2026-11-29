CREATE TABLE nfc_settings (store_id INTEGER PRIMARY KEY REFERENCES store(id),enabled INTEGER NOT NULL DEFAULT 0);
CREATE TABLE nfc_terminal (
 id TEXT PRIMARY KEY,store_id INTEGER NOT NULL REFERENCES store(id),owner_uid TEXT NOT NULL REFERENCES staff_account(uid),
 name TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,revoked INTEGER NOT NULL DEFAULT 0,last_seen INTEGER NOT NULL DEFAULT 0,
 enroll_until INTEGER NOT NULL DEFAULT 0,enroll_label TEXT NOT NULL DEFAULT '',enroll_outcome TEXT NOT NULL DEFAULT 'APPROVED'
);
CREATE INDEX nfc_terminal_store ON nfc_terminal(store_id);
CREATE TABLE nfc_card (
 id TEXT PRIMARY KEY,store_id INTEGER NOT NULL REFERENCES store(id),uid_hash TEXT NOT NULL,label TEXT NOT NULL,
 outcome TEXT NOT NULL DEFAULT 'APPROVED',enabled INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX nfc_card_store_uid ON nfc_card(store_id,uid_hash);
CREATE TABLE nfc_checkout (
 payment_id TEXT PRIMARY KEY REFERENCES payment(id),terminal_id TEXT NOT NULL REFERENCES nfc_terminal(id),
 phase TEXT NOT NULL DEFAULT 'WAITING',expires INTEGER NOT NULL,notice TEXT NOT NULL DEFAULT '',approval_id TEXT,uid_hash TEXT
);
CREATE UNIQUE INDEX nfc_terminal_waiting ON nfc_checkout(terminal_id) WHERE phase='WAITING';
