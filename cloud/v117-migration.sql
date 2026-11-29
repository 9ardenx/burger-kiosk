CREATE TABLE order_receipt (
 order_id TEXT PRIMARY KEY REFERENCES orders(id), access_token TEXT NOT NULL,
 store_snapshot TEXT NOT NULL, payment_snapshot TEXT, historical INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE payment_refund (
 payment_id TEXT PRIMARY KEY REFERENCES payment(id), status TEXT NOT NULL DEFAULT 'PENDING',
 request_key TEXT NOT NULL, reason TEXT NOT NULL, restock INTEGER NOT NULL,
 requested_by TEXT NOT NULL, expected_status TEXT NOT NULL, amount INTEGER NOT NULL,
 requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, confirmed_at TEXT,
 lease_owner TEXT, lease_until INTEGER NOT NULL DEFAULT 0, last_error TEXT NOT NULL DEFAULT ''
);
CREATE TRIGGER refund_blocks_kitchen BEFORE UPDATE OF status ON orders
WHEN NEW.status != OLD.status AND EXISTS (
 SELECT 1 FROM payment_refund r JOIN payment p ON p.id=r.payment_id
 WHERE p.order_id=OLD.id AND r.status='PENDING'
)
BEGIN SELECT RAISE(ABORT,'REFUND_IN_PROGRESS'); END;
