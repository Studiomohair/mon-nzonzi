-- Suivi des inscriptions nzonzi (16/12/2026), affiché dans l'onglet Nzonzi de l'admin.
-- Même principe que le compteur du site (0017) : sans cookie, aucune adresse IP en base.
-- signup_funnel_daily : nombre de personnes par jour (heure de Paris) et par étape :
--   page (ouvre /partenaire/inscription), debut (commence à remplir le formulaire), erreur (envoi refusé : champ manquant…).
CREATE TABLE signup_funnel_daily (
 day TEXT NOT NULL,
 step TEXT NOT NULL,
 people INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY (day, step)
);
--> statement-breakpoint
-- Empreintes du jour (SHA-256 du sel du jour + IP + navigateur) pour compter une seule fois une personne par étape. Effacées le lendemain.
CREATE TABLE signup_funnel_seen (
 hash TEXT NOT NULL,
 step TEXT NOT NULL,
 day TEXT NOT NULL,
 PRIMARY KEY (hash, step)
);
--> statement-breakpoint
CREATE INDEX signup_funnel_seen_day ON signup_funnel_seen (day);
--> statement-breakpoint
-- Premier champ rempli dans le formulaire de profil (nzonzi sans profil envoyé) : repère les profils commencés puis abandonnés.
ALTER TABLE nzonzi_accounts ADD COLUMN profile_started_at TEXT;
