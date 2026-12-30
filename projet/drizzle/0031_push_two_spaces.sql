-- Notifications : un même navigateur peut être abonné pour son compte famille ET pour son compte nzonzi.
-- Avant, une seule ligne par navigateur : ouvrir un espace coupait sans le dire les notifications de l'autre.
-- Les abonnements existants sont recopiés tels quels.
CREATE TABLE push_subscriptions_2 (
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('famille', 'nzonzi')),
  account_id TEXT NOT NULL,
  session_hash TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  last_sent_at TEXT,
  PRIMARY KEY (endpoint, role)
);
INSERT INTO push_subscriptions_2 (endpoint, p256dh, auth, role, account_id, session_hash, created_at, last_sent_at)
  SELECT endpoint, p256dh, auth, role, account_id, session_hash, created_at, last_sent_at FROM push_subscriptions;
DROP TABLE push_subscriptions;
ALTER TABLE push_subscriptions_2 RENAME TO push_subscriptions;
CREATE INDEX IF NOT EXISTS push_subscriptions_account ON push_subscriptions (role, account_id);
CREATE INDEX IF NOT EXISTS push_subscriptions_session ON push_subscriptions (session_hash);
