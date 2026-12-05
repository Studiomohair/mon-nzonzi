-- Visites des fiches nzonzi (05/12/2026), affichées à chaque nzonzi dans son espace. Voir worker/index.js, « Visites des fiches ».
-- Compteur interne, sans cookie : une visite = une personne (adresse IP + navigateur) qui ouvre la fiche, comptée une fois
-- par jour (heure de Paris). Les robots et le nzonzi lui-même ne sont pas comptés.
-- profile_views : seuls les totaux par fiche et par jour sont gardés.
CREATE TABLE profile_views (
 profile_slug TEXT NOT NULL,
 day TEXT NOT NULL,
 visits INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY (profile_slug, day)
);
--> statement-breakpoint
-- Sel aléatoire du jour : il sert à repérer une 2e ouverture de la même fiche le même jour. Supprimé le lendemain,
-- ce qui rend les empreintes impossibles à relier à une adresse IP.
CREATE TABLE profile_view_salts (
 day TEXT PRIMARY KEY NOT NULL,
 salt TEXT NOT NULL
);
--> statement-breakpoint
-- Empreintes du jour (SHA-256 du sel + IP + navigateur + fiche), jamais l'adresse IP. Supprimées le lendemain.
CREATE TABLE profile_view_seen (
 hash TEXT PRIMARY KEY NOT NULL,
 day TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX profile_view_seen_day ON profile_view_seen (day);
