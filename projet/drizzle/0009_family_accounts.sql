-- Comptes famille (29/11/2026). Voir worker/family.js.
-- Une famille crée son compte (email + mot de passe) pour envoyer une demande à un nzonzi.
-- password_hash : « pbkdf2-sha256$<itérations>$<sel>$<empreinte> » (le mot de passe n'est jamais stocké en clair).
-- verified_at : date à laquelle la famille a saisi le code reçu par email (compte inutilisable avant).
-- Les demandes de la famille sont retrouvées par son email vérifié (contact_requests.family_email).
CREATE TABLE family_accounts (
 id TEXT PRIMARY KEY NOT NULL,
 email TEXT NOT NULL UNIQUE,
 name TEXT NOT NULL DEFAULT '',
 phone TEXT NOT NULL DEFAULT '',
 password_hash TEXT NOT NULL,
 verified_at TEXT,
 failed_logins INTEGER NOT NULL DEFAULT 0,
 locked_until TEXT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
--> statement-breakpoint
-- Sessions de connexion (cookie mnz_famille, 30 jours). token_hash : empreinte SHA-256 du cookie.
CREATE TABLE family_sessions (
 token_hash TEXT PRIMARY KEY NOT NULL,
 account_id TEXT NOT NULL,
 created_at TEXT NOT NULL,
 expires_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX family_sessions_account ON family_sessions (account_id);
--> statement-breakpoint
-- Codes à 6 chiffres envoyés par email. kind : verify (confirmer l'adresse) ou reset (mot de passe oublié).
-- code_hash : empreinte SHA-256 du code. attempts : essais ratés (5 au plus par code).
-- ip_hash : empreinte de l'adresse IP et du jour, pour limiter les envois abusifs.
CREATE TABLE family_codes (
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
CREATE INDEX family_codes_account ON family_codes (account_id, kind, created_at);
--> statement-breakpoint
CREATE INDEX family_codes_ip ON family_codes (ip_hash, created_at);
