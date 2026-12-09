-- Suivi des nzonzi, lots 2 et 3 (09/12/2026). Voir worker/followup.js.
-- last_login_at : dernière connexion à l'espace nzonzi (relance d'inactivité). Les comptes existants partent du 09/12/2026.
-- news_opt_out : 1 si le nzonzi ne veut plus le bilan du mois ni les relances d'inactivité (désinscription en un clic).
-- unsubscribe_token : clé aléatoire du lien de désinscription (/partenaire/emails?cle=…), créée au premier envoi.
ALTER TABLE nzonzi_accounts ADD COLUMN last_login_at TEXT;
--> statement-breakpoint
ALTER TABLE nzonzi_accounts ADD COLUMN news_opt_out INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE nzonzi_accounts ADD COLUMN unsubscribe_token TEXT;
--> statement-breakpoint
UPDATE nzonzi_accounts SET last_login_at = '2026-12-09T00:00:00.000Z';
--> statement-breakpoint
CREATE UNIQUE INDEX nzonzi_accounts_unsubscribe ON nzonzi_accounts (unsubscribe_token);
