-- Pays des visiteurs du site (18/12/2026), comptés par le site lui-même (voir worker/index.js, recordSiteVisit).
-- Le pays vient de Cloudflare (request.cf.country, code à 2 lettres déduit de la connexion) ; l'adresse IP n'est pas gardée.
-- Seulement des totaux par jour et par pays : rien qui permette de retrouver une personne.
CREATE TABLE site_countries_daily (
 day TEXT NOT NULL,
 country TEXT NOT NULL,
 visitors INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY (day, country)
);
