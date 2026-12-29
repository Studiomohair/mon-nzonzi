-- Notifications sur le téléphone (Web Push, worker/push.js).
-- Clé VAPID du site, créée une seule fois par le Worker au premier besoin.
CREATE TABLE IF NOT EXISTS push_keys (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  public_key TEXT NOT NULL,
  private_jwk TEXT NOT NULL,
  created_at TEXT NOT NULL
);
-- Un abonnement par navigateur (endpoint), lié à un compte famille ou nzonzi et à la session qui l'a activé.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('famille', 'nzonzi')),
  account_id TEXT NOT NULL,
  session_hash TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  last_sent_at TEXT
);
CREATE INDEX IF NOT EXISTS push_subscriptions_account ON push_subscriptions (role, account_id);
CREATE INDEX IF NOT EXISTS push_subscriptions_session ON push_subscriptions (session_hash);
