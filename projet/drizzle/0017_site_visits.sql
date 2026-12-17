-- Compteur de visiteurs du site en temps réel (15/12/2026), affiché dans l'onglet Visites de l'admin.
-- Même principe que les visites des fiches (0012) : sans cookie, aucune adresse IP en base.
-- site_visits_daily : seuls les totaux par jour (heure de Paris) sont gardés.
CREATE TABLE site_visits_daily (
 day TEXT PRIMARY KEY NOT NULL,
 visitors INTEGER NOT NULL DEFAULT 0,
 views INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
-- Présence du jour : empreinte (SHA-256 du sel du jour + IP + navigateur), dernière page ouverte et son heure.
-- Sert à compter les visiteurs « en ce moment » et à ne compter qu'une fois une personne dans la journée. Effacée le lendemain.
CREATE TABLE site_presence (
 hash TEXT PRIMARY KEY NOT NULL,
 day TEXT NOT NULL,
 last_at INTEGER NOT NULL,
 path TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX site_presence_last ON site_presence (last_at);
--> statement-breakpoint
CREATE INDEX site_presence_day ON site_presence (day);
