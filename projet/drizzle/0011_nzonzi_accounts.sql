-- Comptes nzonzi avec mot de passe (05/12/2026). Voir worker/nzonzi-account.js.
-- Remplace la connexion Cloudflare Access (code à usage unique) pour l'espace nzonzi. L'admin reste derrière Access.
-- id : identifiant du nzonzi (nzozi_profiles.user_id, stripe_accounts.user_id, bookings.user_id, photos R2).
--      Un nzonzi déjà inscrit avec Access retrouve son profil : son compte reprend l'ancien user_id lié à son email.
-- password_hash : « pbkdf2-sha256$<itérations>$<sel>$<empreinte> » (jamais en clair). verified_at : code email saisi.
CREATE TABLE nzonzi_accounts (
 id TEXT PRIMARY KEY NOT NULL,
 email TEXT NOT NULL UNIQUE,
 name TEXT NOT NULL DEFAULT '',
 password_hash TEXT NOT NULL,
 verified_at TEXT,
 failed_logins INTEGER NOT NULL DEFAULT 0,
 locked_until TEXT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
--> statement-breakpoint
-- Sessions (cookie mnz_nzonzi, 30 jours). token_hash : empreinte SHA-256 du cookie.
CREATE TABLE nzonzi_sessions (
 token_hash TEXT PRIMARY KEY NOT NULL,
 account_id TEXT NOT NULL,
 created_at TEXT NOT NULL,
 expires_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX nzonzi_sessions_account ON nzonzi_sessions (account_id);
--> statement-breakpoint
-- Codes à 6 chiffres envoyés par email (verify : confirmer l'adresse, reset : mot de passe oublié). Même format que family_codes.
CREATE TABLE nzonzi_codes (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 account_id TEXT NOT NULL,
 kind TEXT NOT NULL,
 code_hash TEXT NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 0,
 ip_hash TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL,
 expires_at TEXT NOT NULL,
 used_at TEXT
);
--> statement-breakpoint
CREATE INDEX nzonzi_codes_account ON nzonzi_codes (account_id, kind, created_at);
--> statement-breakpoint
CREATE INDEX nzonzi_codes_ip ON nzonzi_codes (ip_hash, created_at);
