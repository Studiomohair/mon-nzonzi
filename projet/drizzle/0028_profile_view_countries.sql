-- Pays des visites des fiches nzonzi (28/12/2026), pour le bilan de la semaine envoyé à chaque nzonzi (worker/followup.js, N14).
-- Une ligne par fiche, par jour (heure de Paris) et par pays : code à 2 lettres fourni par Cloudflare, « XX » s'il est inconnu.
-- Seulement des totaux, comme profile_views (0012) : ni adresse IP, ni empreinte.
CREATE TABLE profile_view_countries (
 profile_slug TEXT NOT NULL,
 day TEXT NOT NULL,
 country TEXT NOT NULL,
 visits INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY (profile_slug, day, country)
);
